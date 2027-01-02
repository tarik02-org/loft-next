import { dialogLater } from "@loft/ui/dialogs";

// Dialogs that the first screen can open, and does not load for that.

export const SearchDialog = dialogLater(() =>
  import("#/components/search/SearchDialog.tsx").then((part) => part.SearchDialog),
);
export const SnoozeDialog = dialogLater(() =>
  import("#/components/projects/SnoozeDialog.tsx").then((part) => part.SnoozeDialog),
);
export const NewEnvironmentDialog = dialogLater(() =>
  import("#/components/environments/NewEnvironmentDialog.tsx").then((part) => part.NewEnvironmentDialog),
);
export const NewRuleDialog = dialogLater(() =>
  import("#/components/permissions/NewRuleDialog.tsx").then((part) => part.NewRuleDialog),
);
export const FolderDialog = dialogLater(() =>
  import("#/components/folders/FolderDialog.tsx").then((part) => part.FolderDialog),
);
export const MakeProjectDialog = dialogLater(() =>
  import("#/components/projects/MakeProjectDialog.tsx").then((part) => part.MakeProjectDialog),
);
export const MoveDialog = dialogLater(() =>
  import("#/components/projects/MoveDialog.tsx").then((part) => part.MoveDialog),
);
export const RemoveProjectDialog = dialogLater(() =>
  import("#/components/projects/RemoveProjectDialog.tsx").then((part) => part.RemoveProjectDialog),
);
export const SubscriptionsDialog = dialogLater(() =>
  import("#/components/subscriptions/SubscriptionsDialog.tsx").then((part) => part.SubscriptionsDialog),
);
export const UnsavedDialog = dialogLater(() =>
  import("#/components/files/UnsavedDialog.tsx").then((part) => part.UnsavedDialog),
);
export const TrustNamed = dialogLater(() =>
  import("#/components/environments/TrustNamed.tsx").then((part) => part.TrustNamed),
);
export const AddPluginDialog = dialogLater(() =>
  import("#/components/settings/AddPluginDialog.tsx").then((part) => part.AddPluginDialog),
);
