import { useLayoutEffect, useRef } from "react";

/** Has the person choose files, and gives them on with where they go. Nothing happens if they leave it. */
export function useChooseFiles<To>(then: (to: To, files: ReadonlyArray<File>) => void): (to: To) => void {
  // What is known may have changed by the time they have chosen.
  const latest = useRef(then);
  useLayoutEffect(() => {
    latest.current = then;
  });
  return (to) => {
    const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, hidden: true });
    input.addEventListener("change", () => {
      input.remove();
      latest.current(to, [...(input.files ?? [])]);
    });
    input.addEventListener("cancel", () => {
      input.remove();
    });
    // Safari may let go of one that is nowhere, before it has told of the files.
    document.body.append(input);
    input.click();
  };
}
