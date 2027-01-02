import type * as Settings from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { Problem } from "@loft/ui/notes";
import { OpenSource } from "@loft/ui/settingsLayout";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { pluginPageId } from "@loft/domain/SettingsPlace";
import { PAGES, PLUGINS as PARTS } from "@loft/domain/settingsPages";
import { Things } from "@loft/ui/Things";
import { PuzzleIcon } from "lucide-react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { usePlaceSettings, OnlyEverywhere, SameInAllZones } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { Switches } from "#/components/settings/SettingsFields.tsx";
import { AddPluginDialog } from "#/components/settings/AddPluginDialog.tsx";
import { isLasting, removal, removeLabel, usePluginRow } from "#/components/settings/plugins/pluginRow.tsx";
import { usePlugins } from "#/plugins/plugins.ts";
import { distrustPublisher } from "@loft/client/plugins/plugins";

/** Whose plugins are here, and may come by themselves. */
const publishersOf = (infos: ReadonlyArray<PluginInfo>) => {
  const theirs = Map.groupBy(
    infos.flatMap(({ name, signer }) =>
      signer?._tag === "Publisher" && signer.name !== null
        ? [{ plugin: name, name: signer.name, fingerprint: signer.fingerprint }]
        : [],
    ),
    ({ fingerprint }) => fingerprint,
  );
  return [...theirs].flatMap(([fingerprint, all]) =>
    all.slice(0, 1).map(({ name }) => ({ fingerprint, name, plugins: all.map(({ plugin }) => plugin).join(", ") })),
  );
};

function Publishers({ infos }: { readonly infos: ReadonlyArray<PluginInfo> }) {
  const publishers = publishersOf(infos);
  return (
    publishers.length > 0 && (
      <Things
        {...PARTS.publishers}
        empty={null}
        opens={() => "nothing"}
        things={publishers}
        keyOf={({ fingerprint }) => fingerprint}
        nameOf={({ name }) => name}
        detail={({ fingerprint, plugins }) => `${plugins} · ${fingerprint}`}
        warning={({ plugins }) => `${plugins} stays, but no longer updates automatically.`}
        onRemove={({ fingerprint }) => distrustPublisher(fingerprint)}
      />
    )
  );
}

/** Which plugins there are. Each leads to its page. */
function Installed() {
  const { infos = [] } = usePlugins();
  const { error, state, control, entries, more, dialogs } = usePluginRow();
  const openSettings = useOpenSettings();
  return (
    <>
      <Things
        {...PARTS.installed}
        learnMore="Turning a plugin off hides its tools and tabs. Its data stays until you delete it."
        empty="No plugins."
        things={infos}
        error={error}
        dialog={(_plugin, onClose) => <AddPluginDialog onClose={onClose} />}
        onOpen={({ id }) => {
          openSettings(pluginPageId(id));
        }}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        detail={({ description }) => description}
        state={state}
        control={control}
        entries={entries}
        more={more}
        removeLabel={removeLabel}
        isLasting={isLasting}
        removal={removal}
      />
      <Publishers infos={infos} />
      {dialogs}
    </>
  );
}

/** What links to the switch of a plugin have. */
const pluginKey = (id: PluginId) => `plugin ${id}`;
/** The plugins that a place has a switch for. */
export const switchedPlugins = (
  infos: ReadonlyArray<PluginInfo>,
  { plugins = {} }: Settings.Settings,
  inherited: Pick<Settings.Resolved, "plugins">,
): ReadonlyArray<PluginInfo> =>
  infos.filter(
    // Also one that does not run, as long as somebody says something of it.
    ({ id, isByPlace }) => isByPlace || plugins[id] !== undefined || inherited.plugins.has(id),
  );

function Plugins() {
  const { infos = [] } = usePlugins();
  const { settings, local, inherited, change, problem, kind } = usePlaceSettings();
  const openSource = useOpenSource("plugins");
  const things = switchedPlugins(infos, settings, inherited).map(({ id, name, description }) => ({
    name: id,
    title: `${name} for agents`,
    description,
    row: pluginKey(id),
  }));

  return (
    <>
      <Problem error={problem} />
      <OpenSource value={openSource}>
        <Switches
          part={PARTS.plugins}
          things={things}
          own={local.plugins ?? {}}
          inherited={inherited.plugins}
          usual
          onChange={(plugins) => change(withSaid(settings, { plugins }))}
        />
      </OpenSource>
      {(kind === "zone" || kind === "global") && (
        <>
          <OnlyEverywhere>
            <Installed />
          </OnlyEverywhere>
          <SameInAllZones what="Installed plugins" />
        </>
      )}
    </>
  );
}

export const pluginsPage: OwnPage = {
  ...PAGES.plugins,
  icon: PuzzleIcon,
  parts: Object.values(PARTS),
  Things: thingsOf(usePlugins, ({ infos = [] }) => [
    ...infos
      .filter(({ isByPlace }) => isByPlace)
      .map(({ id, name }) => ({ key: pluginKey(id), title: `${name} for agents`, detail: PARTS.plugins.title })),
    ...infos.map(({ id, name, description }) => ({ key: id, title: name, words: description })),
    ...publishersOf(infos).map(({ fingerprint, name, plugins }) => ({
      key: fingerprint,
      title: name,
      words: `${plugins} ${fingerprint}`,
    })),
  ]),
  body: Plugins,
};
