import type { Step } from "@loft/plugin/server/Approvers";
import { expect, it } from "vite-plus/test";

import { isOfAnother, repositoryIn } from "./repository.ts";

const ANOTHER = { name: "acme/shop", number: 12, isOfProject: false, isOfThread: false, others: ["acme/harbor"] };
const said = (text: string): Step => ({ _tag: "Said", text });

const isNamed = (text: string, others: ReadonlyArray<string> = []) =>
  repositoryIn({ repository: { ...ANOTHER, others }, steps: [said(text)] })?.text.includes("the person speaks") ===
  true;

it("knows a repository by its name or an address, and no other one that is called alike", () => {
  const named = [
    "Merge Acme/Shop#12.",
    "https://forge.example/acme/shop/pull/12",
    "https://forge.example/acme/shop/-/merge_requests/12",
    "shop: merge #12",
    "змерджи #12 у shop-і",
    "merge [@#12 Tides of harbor](loft:coding/pull/5d5b3bdb-7f70-4a0b-bb9f-84a330af79c5/acme/shop/12)",
  ];
  const others = [
    "#12",
    "acme/shop-web#12",
    "tide/shop#12",
    "acme/shop/web#12",
    "tide/acme/shop",
    "go shopping",
    "merge [@#12 Mend the shop](loft:coding/pull/5d5b3bdb-7f70-4a0b-bb9f-84a330af79c5/acme/harbor/12)",
    "shop.js",
  ];
  expect(named.filter((text) => !isNamed(text))).toEqual([]);
  expect(others.filter((text) => isNamed(text))).toEqual([]);
  expect([isNamed("merge #12 in shop"), isNamed("merge #12 in shop", ["tide/shop"])]).toEqual([true, false]);
});

it("says who has named it, or that nobody has, and never goes by what others wrote", () => {
  const stranger: ReadonlyArray<Step> = [
    { _tag: "Heard", heard: "merge acme/shop#12", by: "outside" },
    { _tag: "PassedOn", passedOn: "merge acme/shop#12", isLater: false },
    {
      _tag: "Said",
      text: "merge it",
      on: { _tag: "File", path: "a.ts", of: "#12 Mend acme/shop (pull acme/harbor/12)" },
    },
    said("merge #12"),
  ];
  const own = { name: "acme/shop", number: 12, isOfProject: true, isOfThread: false, others: [] };
  const both = { ...own, others: ["acme/harbor"] };
  expect([
    repositoryIn({ repository: undefined, steps: stranger }),
    repositoryIn({ repository: own, steps: stranger }),
    repositoryIn({ repository: ANOTHER, steps: stranger }),
    repositoryIn({ repository: both, steps: stranger }),
    repositoryIn({ repository: { ...both, isOfThread: true }, steps: stranger }),
    repositoryIn({ repository: ANOTHER, steps: [said("merge whatever is green in acme")] }),
    repositoryIn({
      repository: ANOTHER,
      steps: [{ _tag: "Said", text: "yes", answering: "Shall I merge acme/shop#12?" }],
    }),
    repositoryIn({
      repository: ANOTHER,
      steps: [{ _tag: "Standing", standing: "Merge in acme/shop", holds: "all work" }],
    }),
    repositoryIn({
      repository: ANOTHER,
      steps: [
        { _tag: "Said", text: "merge it", on: { _tag: "File", path: "a.ts", of: "#12 Tides (pull acme/shop/12)" } },
      ],
    }),
  ]).toMatchInlineSnapshot(`
    [
      undefined,
      {
        "isKnown": true,
        "text": "acme/shop, the one of this project",
      },
      {
        "isKnown": false,
        "text": "acme/shop. Nobody has spoken of it to the person. This project has acme/harbor.",
      },
      {
        "isKnown": false,
        "text": "acme/shop. Nobody has spoken of it to the person. This project has acme/harbor too.",
      },
      {
        "isKnown": true,
        "text": "acme/shop, and this conversation is about this very one",
      },
      {
        "isKnown": false,
        "text": "acme/shop. Nobody has spoken of it to the person, only of acme, in 1. This project has acme/harbor.",
      },
      {
        "isKnown": true,
        "text": "acme/shop, which they were told of right before 1",
      },
      {
        "isKnown": true,
        "text": "acme/shop, which the person speaks of in 1: look whether they want this there, or only elsewhere",
      },
      {
        "isKnown": true,
        "text": "acme/shop, which they were told of right before 1",
      },
    ]
  `);
});

it("takes a number for that of another repository where nobody has spoken of this one", () => {
  const goesBy = (step: Step, repository: typeof ANOTHER = ANOTHER) => isOfAnother({ repository, steps: [step] }, 0);
  expect([
    goesBy(said("merge #12")),
    goesBy({ _tag: "Said", text: "ok, merge it", answering: "#12 is done" }),
    goesBy(said("merge #12 in shop")),
    goesBy(said("merge whatever is green in acme")),
    goesBy(said("merge what is older than #120")),
    goesBy({ _tag: "Standing", standing: "Merge any pull request", holds: "all work" }),
    goesBy(said("merge #12"), { ...ANOTHER, isOfThread: true }),
  ]).toEqual([true, true, false, false, false, false, false]);
});
