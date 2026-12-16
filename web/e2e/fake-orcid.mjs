/**
 * A stand-in for orcid.org's OAuth endpoints, for e2e tests only. The second test server
 * (see playwright.config.ts) points ORCID_BASE_URL here.
 *
 * /oauth/authorize sends the browser straight back with a code. A `fake_orcid` cookie, if set
 * (cookies on localhost are shared across ports), becomes the code, so a test can pick what
 * /oauth/token answers:
 *   member (default)  a researcher's iD and name
 *   admin             the iD listed in ADMIN_IDS
 *   noname            an iD with no public name
 *   rejected          HTTP 400, as for an expired code
 *   down              HTTP 503
 *   garbage           HTTP 200 with a body that isn't JSON
 *   noid              JSON without an iD
 *   drop              the connection is cut, as when ORCID is unreachable
 */
import http from "node:http";

const port = Number(process.env.FAKE_ORCID_PORT ?? 3199);
export const IDS = { member: "0000-0002-1825-0097", admin: "0000-0001-5109-3700", noname: "0000-0002-9079-593X" };

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    if (url.pathname === "/") return res.end("fake orcid");
    if (url.pathname === "/oauth/authorize") {
      const back = new URL(url.searchParams.get("redirect_uri"));
      const pick = /(?:^|;\s*)fake_orcid=([a-z]+)/.exec(req.headers.cookie ?? "");
      back.searchParams.set("code", pick?.[1] ?? "member");
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/oauth/token" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const form = new URLSearchParams(body);
        const code = form.get("code");
        if (form.get("client_id") !== "fake-client" || form.get("client_secret") !== "fake-secret") {
          res.writeHead(401);
          return res.end();
        }
        const json = (o) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(o));
        };
        if (code === "member") return json({ orcid: IDS.member, name: "Rosalind Testfield" });
        if (code === "admin") return json({ orcid: IDS.admin, name: "Ada Admin" });
        if (code === "noname") return json({ orcid: IDS.noname, name: "  " });
        if (code === "noid") return json({ access_token: "x" });
        if (code === "drop") return req.socket.destroy();
        if (code === "garbage") {
          res.writeHead(200, { "content-type": "text/html" });
          return res.end("<html>maintenance</html>");
        }
        res.writeHead(code === "down" ? 503 : 400);
        res.end();
      });
      return;
    }
    res.writeHead(404);
    res.end();
  })
  .listen(port);
