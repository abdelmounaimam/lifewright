// What happens, one JSON a line (NDJSON), with an empty line now and then so that no proxy closes a quiet stream.

const PING_MS = 15_000;

/**
 * An answer that writes as things happen. `work` gets `send`; the stream ends when `work` does. `gone` is told, once, when
 * the browser left: `work` goes on, and `send` then does nothing.
 */
export function streamLines<E>(
	request: Request,
	o: { gone?: () => void; work: (send: (event: E) => void) => Promise<void> },
): Response {
	let left = false;
	const leave = () => {
		if (left) return;
		left = true;
		o.gone?.();
	};
	request.signal.addEventListener("abort", leave, { once: true });
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		cancel: leave,
		async start(controller) {
			const write = (line: string) => {
				if (left) return;
				try {
					controller.enqueue(encoder.encode(line));
				} catch {
					leave();
				}
			};
			const ping = setInterval(() => write("\n"), PING_MS);
			try {
				await o.work((event) => write(`${JSON.stringify(event)}\n`));
			} finally {
				clearInterval(ping);
				try {
					controller.close();
				} catch {
					// closed by the browser already
				}
			}
		},
	});
	return new Response(body, {
		headers: {
			"content-type": "application/x-ndjson; charset=utf-8",
			"cache-control": "no-cache, no-transform",
			"x-accel-buffering": "no",
		},
	});
}
