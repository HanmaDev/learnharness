// Fork: the slow-request log (moved from the lh-popravke plugin into src/server/slow-requests.ts).
import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { watchSlowRequests } from "../src/server/slow-requests.ts";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("requests over the threshold are logged once, without the query; event streams and fast ones are not", async () => {
	const lines: string[] = [];
	const stop = watchSlowRequests({ thresholdMs: 60, log: (line) => lines.push(line) });
	// A second call (another bundle, a restart of the hook) must not wrap emit twice.
	watchSlowRequests({ thresholdMs: 60, log: (line) => lines.push(line) });
	const server = http.createServer(async (req, res) => {
		if (req.url!.startsWith("/slow")) await wait(120);
		if (req.url === "/stream") {
			res.setHeader("content-type", "text/event-stream");
			await wait(120);
		}
		res.end("ok");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		for (const url of ["/fast", "/slow?token=secret", "/stream"]) await (await fetch(base + url)).text();
		await wait(20);
		assert.equal(lines.length, 1, lines.join("\n"));
		assert.match(lines[0]!, /^spor zahtev: \d+ ms GET \/slow$/);
	} finally {
		stop();
		server.close();
	}
	assert.equal(Object.prototype.hasOwnProperty.call(http.Server.prototype, Symbol.for("lh.slowRequests.originalEmit")), false, "stop() restores the original emit");
});
