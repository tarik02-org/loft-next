import { useViewSet } from "@loft/plugin/client/view";
import { Collapsible } from "@loft/ui/Collapsible";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { PencilIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

import type { useEditing } from "../client/editing.ts";
import type { Issue, Pull } from "../contract/Forge.ts";
import { EditForm } from "./EditForm.tsx";
import { Ago, PersonLabel } from "./presentation.tsx";
import { Prose } from "./Prose.tsx";
import { usePictures } from "./PicturesOf.tsx";
import { isEmpty } from "../client/words.ts";

interface HeadProps {
  readonly item: Pull | Issue;
  /** Of `useMovingTitle`. */
  readonly titleRef: Ref<HTMLHeadingElement>;
  /** Between who wrote it and when it changed. */
  readonly children?: ReactNode;
  /** For who may change the title and the description. */
  readonly editing?: ReturnType<typeof useEditing> | undefined;
}

/** The title with who wrote it, which goes with the page. The form for it takes its place. */
export const Head = ({ item, titleRef, children, editing }: HeadProps) =>
  editing?.edit === undefined ? (
    <Title item={item} titleRef={titleRef} editing={editing}>
      {children}
    </Title>
  ) : (
    <EditForm item={item} editing={editing} />
  );

const Title = ({ item: { title, author, updatedAt }, titleRef, children, editing }: HeadProps) => (
  <header data-anchor="title" className="group/title min-w-0 px-4 pt-4">
    <div className="flex min-w-0 items-start gap-1.5">
      <h2
        ref={titleRef}
        data-find=""
        className="min-w-0 text-lg leading-snug font-semibold wrap-anywhere text-foreground"
      >
        {title}
      </h2>
      {editing !== undefined && (
        <Tip says="Edit title and description">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            className="opacity-0 group-hover/title:opacity-100 focus-visible:opacity-100 max-md:hidden pointer-coarse:opacity-100"
            aria-label="Edit title and description"
            onClick={editing.begin}
          >
            <PencilIcon />
          </Button>
        </Tip>
      )}
    </div>
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <PersonLabel person={author} />
      {children}
      <span>
        updated <Ago at={updatedAt} />
      </span>
    </div>
  </header>
);

const DESCRIPTION = "description";

export function Description({ text }: { readonly text: string }) {
  const { isOfHost } = usePictures();
  const open = useViewSet("comments/long");
  return (
    !isEmpty(text, isOfHost) && (
      <section aria-label="Description" data-anchor={DESCRIPTION}>
        <Collapsible
          folded="28rem"
          expanded={open.has(DESCRIPTION)}
          onToggle={() => {
            open.toggle(DESCRIPTION);
          }}
        >
          <Prose of={DESCRIPTION} text={text} />
        </Collapsible>
      </section>
    )
  );
}
