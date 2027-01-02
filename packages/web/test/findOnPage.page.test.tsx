import { draw } from "./draw.ts";

import { useMatchesOnPage } from "@loft/plugin/kit/useFindOnPage";
import { useRef } from "react";
import { expect, it } from "vite-plus/test";

/** A text that is drawn as a whole, with the lines that its parts begin at. */
function Read() {
  const root = useRef<HTMLDivElement>(null);
  const found = useMatchesOnPage(root, "tide");

  return (
    <div ref={root}>
      <div data-anchored-scroll="">
        <div data-find="">
          <p data-anchor="1">High tide</p>
          <p data-anchor="7">Low tide</p>
        </div>
      </div>
      <output>{found.map(({ anchor }) => anchor).join()}</output>
    </div>
  );
}

it("knows at which line of a text each match is, for who looks from the middle of it", () => {
  const { place } = draw(<Read />);
  expect(place.querySelector("output")?.textContent).toBe("1,7");
});
