import * as Effect from "effect/Effect";
import * as net from "node:net";

/** As PgBouncer does, it refuses whoever connects with a setting that it does not know, and passes on all others. Answers its port. */
export const pooler = Effect.fnUntraced(function* (to: URL) {
  const server = yield* Effect.acquireRelease(
    Effect.callback<net.Server>((resume) => {
      const made = net.createServer((client) => {
        client.on("error", () => client.destroy());
        client.once("data", (first) => {
          if (first.includes("jit\0") || first.includes("random_page_cost\0")) {
            const said = Buffer.from("SFATAL\0C08P01\0Munsupported startup parameter: jit\0\0");
            const head = Buffer.alloc(5, "E");
            head.writeInt32BE(said.length + 4, 1);
            client.end(Buffer.concat([head, said]));
            return;
          }
          const database = net.connect(Number(to.port || 5432), to.hostname);
          database.on("error", () => client.destroy());
          client.on("close", () => database.destroy());
          database.write(first);
          client.pipe(database);
          database.pipe(client);
        });
      });
      made.listen(0, "127.0.0.1", () => resume(Effect.succeed(made)));
    }),
    (opened) => Effect.sync(() => opened.close()),
  );
  const address = server.address();
  return typeof address === "object" ? address?.port : undefined;
});
