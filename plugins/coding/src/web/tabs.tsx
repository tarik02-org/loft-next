import { ProjectId } from "@loft/domain/Project";
import type { FoundPage, MentionLook } from "@loft/plugin/web/Mentions";
import { makeTab } from "@loft/plugin/web/Tab";
import type { TabLabel } from "@loft/plugin/web/Tab";
import { ArticleOutline } from "@loft/ui/article";
import { later } from "@loft/ui/later";
import { ChangesOutline, CodeOutline } from "@loft/ui/Outline";
import * as PosixPath from "@loft/utils/PosixPath";
import {
  CircleDotIcon,
  FileDiffIcon,
  FileIcon,
  GitBranchIcon,
  GitPullRequestArrowIcon,
  GitPullRequestIcon,
  ImageIcon,
} from "lucide-react";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { useCommit, useCommitAt, useForgeOf, useItemAt, usePull, useWantedChanges, within } from "../client/coding.ts";
import type { Coding } from "../client/coding.ts";
import { SHOW_CHANGES, SHOW_LIST } from "../client/commands.ts";
import { pageOfFile } from "../client/pageOfFile.ts";
import { pictureUrl } from "../client/pictures.ts";
import { CHANGES_TAB, CODE, COMMIT_TAB, FILE_TAB, ITEM, LIST, MINE, MY_ISSUES, PICTURE_TAB } from "../client/tabs.ts";
import { nameOf, shortCommit, shortNameOf } from "../contract/Forge.ts";
import type { CommitRef, FileRef, ItemRef, ShownForge } from "../contract/Forge.ts";
import { CHANGES, COMMIT, commitOfMention, mentionOf, mentionOfCommit, refOfMention } from "../mention.ts";
import { CHANGES_LABEL, ChangesLabel } from "./ChangesLabel.tsx";
import { ItemChoices } from "./ItemChoices.tsx";
import { PicturesOf } from "./PicturesOf.tsx";
import { COMMIT_LOOK, StateIcon, lookOf } from "./presentation.tsx";
import { WaitingPulls } from "./WaitingPulls.tsx";
import { useItemLabel } from "./useItemLabel.tsx";

const ItemTab = later(() => import("./ItemTab.tsx").then((file) => file.ItemTab));
const CodePage = later(() => import("./CodeTab.tsx").then((file) => file.CodePage));
const CommitTab = later(() => import("./CommitTab.tsx").then((file) => file.CommitTab));
const HostedFile = later(() => import("./HostedFile.tsx").then((file) => file.HostedFile));
const PictureTab = later(() => import("./PictureTab.tsx").then((file) => file.PictureTab));
const MyPulls = later(() => import("./MyPulls.tsx").then((file) => file.MyPulls));
const MyIssues = later(() => import("./MyIssues.tsx").then((file) => file.MyIssues));
const ChangesTab = later(() => import("./ChangesTab.tsx").then((file) => file.ChangesTab));
const ListTab = later(() => import("./ListTab.tsx").then((file) => file.ListTab));

/** The kinds of tabs there are. The label of one is drawn outside of it, and needs the same to ask. */
export const makeTabs = (coding: Coding) => {
  const inCoding = within(coding);
  /** With what stands there while the code of the tab is still on the way. */
  const inTab = (outline: ReactNode, tab: ReactNode) => inCoding(<Suspense fallback={outline}>{tab}</Suspense>);
  const item = makeTab(ITEM, {
    render: ({ params, project, shown, become }) =>
      inTab(
        <ArticleOutline />,
        <PicturesOf of={params}>
          <ItemTab
            key={JSON.stringify(params)}
            of={params}
            project={project}
            shown={shown}
            open={ITEM.at}
            become={become}
          />
        </PicturesOf>,
      ),
    page: ({ params, become }) =>
      inTab(
        <ArticleOutline />,
        <PicturesOf of={params}>
          <ItemTab key={JSON.stringify(params)} of={params} project={undefined} shown open={ITEM.at} become={become} />
        </PicturesOf>,
      ),
    Label: ({ params, children }) => inCoding(<ItemLabel of={params}>{children}</ItemLabel>),
    kindLabel: { title: "A pull request, issue or commit", icon: GitPullRequestIcon },
  });
  const code = makeTab(CODE, {
    render: ({ params, shown }) =>
      inTab(
        <ChangesOutline />,
        <PicturesOf of={params}>
          <CodePage key={JSON.stringify(params)} of={params} shown={shown} />
        </PicturesOf>,
      ),
    page: ({ params }) =>
      inTab(
        <ChangesOutline />,
        <PicturesOf of={params}>
          <CodePage key={JSON.stringify(params)} of={params} shown />
        </PicturesOf>,
      ),
    Label: ({ params, children }) => inCoding(<CodeLabel of={params}>{children}</CodeLabel>),
  });
  const file = makeTab(FILE_TAB, {
    render: ({ params, shown }) => inTab(<CodeOutline />, <HostedFile of={params} shown={shown} />),
    page: ({ params }) => inTab(<CodeOutline />, <HostedFile of={params} shown />),
    Label: ({ params, children }) => inCoding(<FileLabel of={params}>{children}</FileLabel>),
  });
  const picture = makeTab(PICTURE_TAB, {
    render: ({ params }) => inTab(null, <PictureTab url={pictureUrl(params, params.address)} name={params.name} />),
    page: ({ params }) => inTab(null, <PictureTab url={pictureUrl(params, params.address)} name={params.name} />),
    Label: ({ params: { address, name }, children }) =>
      children({ title: name, icon: <ImageIcon className="size-3.5" />, link: address }),
  });
  const commit = makeTab(COMMIT_TAB, {
    render: ({ params, shown, become }) =>
      inTab(
        <ArticleOutline />,
        <CommitTab
          key={JSON.stringify(params)}
          of={params}
          shown={shown}
          open={ITEM.at}
          onAccount={(accountId) => {
            become(COMMIT_TAB.at({ ...params, accountId }));
          }}
        />,
      ),
    page: ({ params, become }) =>
      inTab(
        <ArticleOutline />,
        <CommitTab
          key={JSON.stringify(params)}
          of={params}
          shown
          open={ITEM.at}
          onAccount={(accountId) => {
            become(COMMIT_TAB.at({ ...params, accountId }));
          }}
        />,
      ),
    Label: ({ params, children }) => inCoding(<CommitLabel of={params}>{children}</CommitLabel>),
  });
  const mine = makeTab(MINE, {
    render: () => inCoding(<MyPulls title={null} />),
    page: ({ title }) => inCoding(<MyPulls title={title} />),
    Label: ({ children }) =>
      children({ title: "Pull requests", icon: <GitPullRequestArrowIcon className="size-3.5 shrink-0" /> }),
    bar: {
      title: "Pull requests",
      icon: GitPullRequestArrowIcon,
      params: {},
      Count: (props) => inCoding(<WaitingPulls {...props} />),
    },
  });
  const myIssues = makeTab(MY_ISSUES, {
    render: () => inCoding(<MyIssues title={null} />),
    page: ({ title }) => inCoding(<MyIssues title={title} />),
    Label: ({ children }) => children({ title: "Issues", icon: <CircleDotIcon className="size-3.5 shrink-0" /> }),
    bar: { title: "Issues", icon: CircleDotIcon, params: {} },
  });
  const changes = makeTab(CHANGES_TAB, {
    render: ({ params: { of }, project, shown }) =>
      inTab(<ChangesOutline />, <ChangesTab projectId={of ?? project.id} shown={shown} />),
    Label: ({ params: { of }, projectId = of, children }) =>
      projectId === undefined
        ? children(CHANGES_LABEL)
        : inCoding(<ChangesLabel projectId={of ?? projectId}>{children}</ChangesLabel>),
    entry: {
      title: "Changes",
      icon: GitBranchIcon,
      params: {},
      command: SHOW_CHANGES,
      overThread: FileDiffIcon,
    },
  });
  const changed: MentionLook = {
    kind: CHANGES,
    Label: ({ written, children }) => children({ ...CHANGES_LABEL, title: written }),
    tab: (id, projectId) => CHANGES_TAB.at(id === projectId ? {} : { of: ProjectId.make(id) }),
  };
  const list = makeTab(LIST, {
    render: ({ project, shown }) => inCoding(<ListTab project={project} shown={shown} open={ITEM.at} />),
    Label: ({ children }) =>
      children({
        title: "Pull requests and issues",
        icon: <GitPullRequestArrowIcon className="size-3.5 shrink-0" />,
      }),
    entry: {
      title: "Pull requests and issues",
      icon: GitPullRequestArrowIcon,
      params: {},
      command: SHOW_LIST,
      Choices: (props) => inCoding(<ItemChoices list={LIST.at({})} open={ITEM.at} {...props} />),
    },
  });
  const mentionsOf = (kind: ItemRef["kind"]): MentionLook => ({
    kind,
    Label: ({ id, written, children }) => {
      const ref = refOfMention(kind, id);
      return ref === undefined
        ? children({ title: written, icon: <StateIcon look={lookOf({ kind }, "open")} /> })
        : inCoding(
            <ItemLabel of={ref} written={written}>
              {children}
            </ItemLabel>,
          );
    },
    tab: (id) => {
      const ref = refOfMention(kind, id);
      return ref === undefined ? undefined : ITEM.at(ref);
    },
    Page: ({ address, children }) =>
      inCoding(
        <ItemOfPage address={address} kind={kind}>
          {children}
        </ItemOfPage>,
      ),
  });
  const commits: MentionLook = {
    kind: COMMIT,
    Label: ({ id, written, children }) => {
      const ref = commitOfMention(id);
      return ref === undefined
        ? children({ title: written, icon: <StateIcon look={COMMIT_LOOK} /> })
        : inCoding(<CommitLabel of={ref}>{children}</CommitLabel>);
    },
    tab: (id) => {
      const ref = commitOfMention(id);
      return ref === undefined ? undefined : COMMIT_TAB.at(ref);
    },
    Page: ({ address, children }) => inCoding(<CommitOfPage address={address}>{children}</CommitOfPage>),
  };
  return {
    inCoding,
    kinds: [changes, item, code, commit, file, picture, list, mine, myIssues],
    // The first that knows an address has it, and that of a commit in a pull request is known to both.
    mentions: [changed, commits, mentionsOf("pull"), mentionsOf("issue")],
  };
};

/** `app#12`: what it is under is clear from where it is spoken of, and the whole address is said by the link. */
const nameInText = (ref: ItemRef, forge: ShownForge | undefined): string =>
  nameOf({ ...ref, repository: ref.repository.split("/").at(-1) ?? ref.repository }, forge);

function ItemOfPage({
  address,
  kind,
  children,
}: {
  readonly address: string;
  readonly kind: ItemRef["kind"];
  readonly children: (page: FoundPage | undefined) => ReactNode;
}) {
  const found = useItemAt(address);
  return found?.ref.kind === kind ? <Found page={found}>{children}</Found> : children(undefined);
}

function Found({
  page: { ref: of, forge, isOfChanges },
  children,
}: {
  readonly page: NonNullable<ReturnType<typeof useItemAt>>;
  readonly children: (page: FoundPage) => ReactNode;
}) {
  const { want } = useWantedChanges(of);
  return children({
    id: mentionOf(of).id,
    name: nameInText(of, forge),
    ...(isOfChanges ? { onOpen: want } : {}),
  });
}

const ItemLabel = ({
  of,
  written,
  children,
}: {
  readonly of: ItemRef;
  readonly written?: string;
  readonly children: (label: ReturnType<typeof useItemLabel>) => ReactNode;
}) => children(useItemLabel(of, written));

function CommitOfPage({
  address,
  children,
}: {
  readonly address: string;
  readonly children: (page: FoundPage | undefined) => ReactNode;
}) {
  const of = useCommitAt(address);
  return of === undefined ? children(undefined) : <FoundCommit of={of}>{children}</FoundCommit>;
}

function FoundCommit({ of, children }: { readonly of: CommitRef; readonly children: (page: FoundPage) => ReactNode }) {
  const { data } = useCommit(of, false);
  return children({
    id: mentionOfCommit(of).id,
    name: shortCommit(of.commit),
    isId: true,
    about:
      data === undefined
        ? undefined
        : [data.author?.login, new Date(data.at).toLocaleString()].filter((part) => part !== undefined).join(", "),
  });
}

function CodeLabel({ of, children }: { readonly of: ItemRef; readonly children: (label: TabLabel) => ReactNode }) {
  const { forge } = useForgeOf(of);
  // The tab itself asks for it.
  const { data: pull } = usePull(of, false);
  const name = shortNameOf(of, forge);
  return children({
    title: `Changes of ${name}`,
    icon: <FileDiffIcon className="size-3.5" />,
    head: { title: "Changes", below: pull === undefined ? name : `${name} · ${pull.head}` },
    link: pull?.url,
  });
}

function FileLabel({ of, children }: { readonly of: FileRef; readonly children: (label: TabLabel) => ReactNode }) {
  const { account, forge } = useForgeOf(of);
  const name = PosixPath.name(of.path);
  return children({
    title: name,
    icon: <FileIcon className="size-3.5" />,
    head: { title: name, below: `${of.repository} · ${shortCommit(of.commit)}` },
    link: pageOfFile(of, account, forge),
  });
}

function CommitLabel({ of, children }: { readonly of: CommitRef; readonly children: (label: TabLabel) => ReactNode }) {
  // It is known only once somebody has opened it.
  const { data } = useCommit(of, false);
  const name = shortCommit(of.commit);
  return children({
    title: data === undefined ? name : `${name} ${data.title}`,
    icon: <StateIcon look={COMMIT_LOOK} className="size-3.5" />,
    link: data?.url,
  });
}
