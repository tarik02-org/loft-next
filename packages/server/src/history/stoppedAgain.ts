import type * as Thread from "@loft/domain/Thread";

/** Why an agent is not asked to go on once more, for a person. */
export const STOPPED_AGAIN = "The server stopped again while the agent worked on this, so it is not asked once more.";

/** Whether Loft has an agent go on with what the end of its server cut off, and not a person or another provider. */
export const isAfterEnd = (content: Thread.ItemContent | undefined): boolean =>
  content?._tag === "Restart" && content.after === undefined && content.insteadOf === undefined;
