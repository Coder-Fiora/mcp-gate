import readline from 'node:readline';

export async function runStdioBridge(endpointUrl: string, apiKey: string): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  const inFlight = new Set<Promise<void>>();

  const forwardLine = async (line: string) => {
    try {
      const res = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: line,
      });

      if (res.status === 202 || res.status === 204) {
        return;
      }

      const text = await res.text();
      if (text.trim()) {
        process.stdout.write(text.trim() + '\n');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: `stdio bridge error: ${msg}` },
        }) + '\n',
      );
    }
  };

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;

    // Dispatch concurrently so long-running HITL approvals do not block unrelated requests
    const task = forwardLine(line).finally(() => {
      inFlight.delete(task);
    });
    inFlight.add(task);
  }

  if (inFlight.size > 0) {
    await Promise.allSettled([...inFlight]);
  }
}
