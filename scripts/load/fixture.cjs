const dns = require("node:dgram").createSocket("udp4");
const http = require("node:http");

let queries = 0;
dns.on("message", (query, peer) => {
  let pos = 12;
  const labels = [];
  while (query[pos]) {
    const n = query[pos++];
    labels.push(query.subarray(pos, pos + n).toString());
    pos += n;
  }
  queries++;
  const isA = query.readUInt16BE(pos + 1) === 1;
  const head = Buffer.from(query.subarray(0, 12));
  head.writeUInt16BE(0x8180, 2);
  head.writeUInt16BE(isA ? 1 : 0, 6);
  head.writeUInt32BE(0, 8);
  const last = labels[0] === "denied" ? 99 : 10;
  const a = Buffer.from([192, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 11, 207, 96, last]);
  dns.send(Buffer.concat([head, query.subarray(12, pos + 5), ...(isA ? [a] : [])]),
    peer.port, peer.address);
});
dns.bind(53);

let active = 0, peak = 0, total = 0;
http.createServer((req, res) => {
  total++;
  active++;
  peak = Math.max(peak, active);
  res.once("close", () => active--);
  setTimeout(() => {
    if (req.url === "/start") res.writeHead(301, {Location: "/final"});
    res.end("<title>Fixture</title><h1>Ready</h1>");
  }, req.url === "/hold" ? 2500 : 50);
}).listen(80);
http.createServer((req, res) => {
  res.end(JSON.stringify({queries, total, peak, active}));
}).listen(9090);
