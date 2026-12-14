import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { edgeAnswer } from "../../src/edge.ts";

const root = "/pages";
const cert = readFileSync("/etc/pages/tls.crt");

createServer({ cert, key: readFileSync("/etc/pages/tls.key") }, (req, res) => {
  const target = req.url ?? "/";
  const method = req.method ?? "GET";
  const host = req.headers.host ?? "";
  const headers = Object.fromEntries(
    Object.entries(req.headers).flatMap(([name, value]) =>
      typeof value === "string" ? [[name, value]] : [],
    ),
  );
  edgeAnswer(root, { method, host, target, headers }).then(
    (answer) => res.writeHead(answer.status, answer.headers).end(answer.body),
    () => res.writeHead(500).end(),
  );
}).listen(443);
