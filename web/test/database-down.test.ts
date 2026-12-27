/** When Postgres refuses connections, the site reads from the bundled snapshot and refuses changes. */
import assert from "node:assert/strict";
import net from "node:net";
import { after, before, test } from "node:test";
import { closeDb, isDatabaseDown, query, readOnlyCopy, ReadOnlyError, transaction } from "@/lib/db";

const savedUrl = process.env.DATABASE_URL;
let server: net.Server;

/** What Neon answers to every connection once a free project has used up its month. */
function quotaError(): Buffer {
  const fields = "SERROR\0VERROR\0CXX000\0MYour account or project has exceeded the quota. Upgrade your plan to increase limits.\0\0";
  const head = Buffer.alloc(5);
  head.write("E");
  head.writeInt32BE(fields.length + 4, 1);
  return Buffer.concat([head, Buffer.from(fields)]);
}

before(async () => {
  await closeDb();
  server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => socket.end(quotaError()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  process.env.DATABASE_URL = `postgresql://u:p@127.0.0.1:${port}/x`;
});

after(async () => {
  await closeDb();
  server.close();
  if (savedUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = savedUrl;
});

test("reads come from the snapshot", async () => {
  const [row] = await query(`SELECT count(*)::int AS n FROM pathway`);
  assert.ok(row.n > 100);
  assert.equal(await readOnlyCopy(), true);
});

test("changes are refused with a message for the user", async () => {
  await assert.rejects(query(`INSERT INTO app_user (id, name) VALUES ('test:down', 'x')`), ReadOnlyError);
  await assert.rejects(transaction(async (q) => q(`DELETE FROM app_user`)), ReadOnlyError);
});

test("a bad query is not mistaken for a database that is down", async () => {
  await assert.rejects(query(`SELECT * FROM no_such_table`), (err) => !isDatabaseDown(err));
});

test("the live database takes over again once it accepts connections", { skip: !savedUrl }, async (t) => {
  process.env.DATABASE_URL = savedUrl;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  assert.equal(await readOnlyCopy(), false);
});
