import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

/** Statements of today: migrations read what was there on their day, which no schema of today has. */
const OF_TODAY = /^(?:packages|plugins)\/[^/]+\/src\/(?!(?:.+\/)?migrations(?:\/|\.ts$))/;
const isOfToday = (file: string): boolean => OF_TODAY.test(file) && !isForTests(file);

/**
 * `sql<Row>` only claims what a row is, and nobody looks. `rows` of `@loft/database/Store` does. The same goes for a
 * `Statement<{ … }>`, which gives its type to the plain statement that goes there.
 */
export const typedRows = defineRule({
  create(context) {
    if (!isOfToday(fileOf(context))) {
      return {};
    }
    const claimed = (node: ESTree.Node) => {
      context.report({
        node,
        message: "This only claims what a row is. Read it by a schema, with `rows` of @loft/database/Store.",
      });
    };
    return {
      TaggedTemplateExpression(node) {
        if (node.typeArguments && node.tag.type === "Identifier" && node.tag.name === "sql") {
          claimed(node);
        }
      },
      CallExpression(node) {
        if (
          node.typeArguments &&
          node.callee.type === "MemberExpression" &&
          node.callee.object.type === "Identifier" &&
          node.callee.object.name === "sql"
        ) {
          claimed(node);
        }
      },
      TSTypeReference(node) {
        const { typeName, typeArguments } = node;
        const name = typeName.type === "TSQualifiedName" ? typeName.right : typeName;
        if (
          name.type === "Identifier" &&
          name.name === "Statement" &&
          typeArguments?.params.some(({ type }) => type === "TSTypeLiteral") === true
        ) {
          claimed(node);
        }
      },
    };
  },
});

/** A column as text, compared with what comes next: `id::text = ${id}`, `id::text = ANY(${ids})`. */
const AS_TEXT = /\w::text\s*(?:=|<>|!=|\bIN\b|\bIS\s+(?:NOT\s+)?DISTINCT\s+FROM\b)\s*(?:ANY\s*)?\(?\s*$/i;

/** What a column is as text has no index, so PostgreSQL reads the whole table for one row. */
export const wholeIds = defineRule({
  create(context) {
    if (!isOfToday(fileOf(context))) {
      return {};
    }
    return {
      TaggedTemplateExpression({ tag, quasi }) {
        if (tag.type !== "Identifier" || tag.name !== "sql") {
          return;
        }
        for (const part of quasi.quasis) {
          if (!part.tail && AS_TEXT.test(part.value.raw)) {
            context.report({
              node: part,
              message:
                "This reads the whole table. Compare the ID itself: `id = ${uuid(id)}`, or `id = ANY(${uuids(ids)}::uuid[])`, of @loft/database/Store.",
            });
          }
        }
      },
    };
  },
});

/** An array of strings that goes by way of `text[]`, such as `${ids}::text[]::uuid[]`. */
const BY_TEXT = /^::text\[\]::\w+\[\]/;

/** A parameter takes the type of its first cast. A second one is work for PostgreSQL, which does it for each row it looks at. */
export const castOnce = defineRule({
  create(context) {
    if (!isOfToday(fileOf(context))) {
      return {};
    }
    return {
      TaggedTemplateExpression({ tag, quasi }) {
        if (tag.type !== "Identifier" || tag.name !== "sql") {
          return;
        }
        for (const part of quasi.quasis.slice(1)) {
          if (BY_TEXT.test(part.value.raw)) {
            context.report({
              node: part,
              message: "PostgreSQL casts this array again for each row. Strings can be cast at once: `${ids}::uuid[]`.",
            });
          }
        }
      },
    };
  },
});
