import { Button } from "#/base/button.tsx";
import { ListOutline } from "#/motion/Outline.tsx";
import { FolderPlusIcon, RefreshCwIcon, UploadIcon } from "lucide-react";

interface FilesHeadProps {
  readonly filter: string;
  readonly onFilter: (filter: string) => void;
  readonly onRefresh: () => void;
  /** Nothing where there is no environment to have one in. */
  readonly onAddFolder: (() => void) | undefined;
  /** Where files are uploaded to. */
  readonly folder: string;
  readonly isUploading: boolean;
  readonly onUpload: () => void;
}

/** What stands there until the files are known. */
export const FilesOutline = () => (
  <>
    <div className="h-9 shrink-0 border-b max-md:h-12" />
    <ListOutline className="pt-2" />
  </>
);

/** What is above the files: a filter, and what can be done with all of them. */
export const FilesHead = ({
  filter,
  onFilter,
  onRefresh,
  onAddFolder,
  folder,
  isUploading,
  onUpload,
}: FilesHeadProps) => (
  <div className="flex h-9 shrink-0 items-center gap-1 border-b ps-3 pe-1.5 max-md:h-12 max-md:pe-0.5">
    <input
      type="search"
      aria-label="Filter files"
      placeholder="Filter"
      value={filter}
      className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
      onChange={({ currentTarget }) => {
        onFilter(currentTarget.value);
      }}
    />
    <Button
      className="max-md:size-11 max-md:[&_svg]:size-5"
      size="icon-xs"
      variant="ghost-muted"
      aria-label="Refresh"
      title="Refresh"
      onClick={onRefresh}
    >
      <RefreshCwIcon />
    </Button>
    {onAddFolder !== undefined && (
      <Button
        className="max-md:size-11 max-md:[&_svg]:size-5"
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Add a folder"
        title="Add a folder"
        onClick={onAddFolder}
      >
        <FolderPlusIcon />
      </Button>
    )}
    <Button
      className="max-md:size-11 max-md:[&_svg]:size-5"
      size="icon-xs"
      variant="ghost-muted"
      aria-label={`Upload to ${folder}`}
      title={`Upload to ${folder}`}
      disabled={isUploading}
      onClick={onUpload}
    >
      <UploadIcon />
    </Button>
  </div>
);
