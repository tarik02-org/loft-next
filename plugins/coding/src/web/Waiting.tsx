import { ArticleOutline } from "@loft/ui/article";

import { Unread } from "./listParts.tsx";

/** In the place of a pull request, an issue or a commit that was not read yet. */
export const Waiting = ({ error, what }: { readonly error: Error | null; readonly what: string }) =>
  error === null ? (
    <ArticleOutline />
  ) : (
    <div className="flex h-full bg-background">
      <Unread error={error} what={what} />
    </div>
  );
