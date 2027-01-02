import { useViewSet } from "@loft/plugin/client/view";
import { Collapsible } from "@loft/ui/Collapsible";
import type { ReactNode } from "react";

import { useRewriting } from "../client/rewriting.ts";
import type { Comment, ItemRef } from "../contract/Forge.ts";
import { CommentMenu } from "./CommentMenu.tsx";
import { Reactions } from "./Reactions.tsx";
import { RewriteForm } from "./RewriteForm.tsx";
import { Ago, PageLink, PersonLabel } from "./presentation.tsx";
import { Prose } from "./Prose.tsx";
import { usePictures } from "./PicturesOf.tsx";
import { isEmpty } from "../client/words.ts";

interface CommentRowProps {
  /** What it was said about. */
  readonly of: ItemRef;
  readonly comment: Comment;
  /** What it says, without what is seen beside it. */
  readonly text?: string;
  /** Beside who wrote it: what they thought of all, and what can be done with it. */
  readonly children?: ReactNode;
}

/** What somebody wrote. The time leads to it on its host. */
export function CommentRow({ of, comment, text, children }: CommentRowProps) {
  const { id, author, at, url } = comment;
  const said = text ?? comment.body;
  const open = useViewSet("comments/long");
  const { isOfHost } = usePictures();
  const rewriting = useRewriting(of, comment);
  return (
    <article data-anchor={`comment ${id}`} className="px-3 py-2 text-xs">
      {/* On a phone the name goes before what can be done, which is as wide as fingers are. */}
      <div className="flex min-h-6 min-w-0 items-center gap-2 max-md:flex-wrap">
        <h3 className="flex min-w-0 flex-1 max-md:basis-40 items-center gap-2 text-muted-foreground">
          <span data-find="" className="contents">
            <PersonLabel person={author} />
          </span>
          <PageLink url={url} className="shrink-0 hover:text-foreground [a&]:hover:underline">
            <Ago at={at} />
          </PageLink>
        </h3>
        <span className="ms-auto flex shrink-0 items-center gap-2">
          {children}
          <CommentMenu of={of} comment={comment} onEdit={rewriting.begin} />
        </span>
      </div>
      {rewriting.text !== undefined ? (
        <RewriteForm of={of} comment={comment} rewriting={rewriting} />
      ) : (
        !isEmpty(said, isOfHost) && (
          <div className="pt-1">
            <Collapsible
              folded="15rem"
              expanded={open.has(id)}
              onToggle={() => {
                open.toggle(id);
              }}
            >
              <Prose of={id} text={said} />
            </Collapsible>
          </div>
        )
      )}
      <Reactions of={of} comment={comment} />
    </article>
  );
}
