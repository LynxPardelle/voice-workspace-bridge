// The trusted caller binds both callbacks to one dedicated chat and owns the durable
// delivery lock. Never restart an uncertain exchange without reconciling it first.
// Keep the returned receipt private. It contains the two synthetic messages and IDs.
export async function runDesktopExchange({
  read, send, expected, prompt, followUp,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 12,
} = {}) {
  const blocked = { status: "blocked" };
  const unknown = { status: "unknown_delivery" };
  const { threadId, projectId } = expected ?? {};
  const validId = id => typeof id === "string" && /^\S{1,256}$/u.test(id);
  const code = typeof prompt === "string" && prompt.match(/VWB-[0-9a-f]{32}/)?.[0];
  if (!validId(threadId) || !validId(projectId) || !code ||
    prompt !== "Prueba de continuidad. Sin herramientas ni memoria guardada, conserva solo para el siguiente mensaje de este chat el código " + code + ". Responde únicamente LISTO." ||
    followUp !== "Sin usar herramientas, responde solo con el código literal de la prueba de continuidad del mensaje anterior." ||
    !Number.isInteger(attempts) || attempts < 1 || attempts > 12 ||
    [read, send, wait].some(callback => typeof callback !== "function")) return blocked;

  const deadline = Date.now() + 180_000;
  async function bounded(action) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Timeout");
    let timer;
    try {
      return await Promise.race([
        new Promise((_, reject) => { timer = setTimeout(reject, Math.min(20_000, remaining)); }),
        action(),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  const messages = [prompt, followUp];
  const replies = ["LISTO", code];
  let dispatched = 0;
  const observed = [];
  let polls = 0;
  try {
    for (;;) {
      const { listing, thread, turns } = await bounded(read);
      if (listing?.id !== threadId || listing.projectId !== projectId || listing.kind !== "chatgpt" ||
        thread?.id !== threadId || thread.kind !== "chatgpt" ||
        (thread.projectId !== undefined && thread.projectId !== projectId) ||
        !Array.isArray(turns) || turns.length > 2) return blocked;
      const idle = listing.status === "idle" && thread.status?.type === "idle";
      if (!idle && dispatched === 0) return blocked;

      const clean = [];
      for (const turn of [...turns].reverse()) {
        const index = clean.length;
        if (!validId(turn?.id) || turn.error != null || !Array.isArray(turn.items) ||
          (observed[index] && observed[index] !== turn.id) || turn.id === clean[0]?.id) return blocked;
        observed[index] = turn.id;
        const [user, agent] = turn.items;
        if (turn.items.length > 2 || user?.type !== "userMessage" || !Array.isArray(user.content) ||
          user.content.length !== 1 || user.content[0]?.type !== "text" ||
          user.content[0].text !== messages[index] || (agent && agent.type !== "agentMessage")) return blocked;
        if (turn.status !== "completed") {
          if (!dispatched || turn.status !== "inProgress" || index !== turns.length - 1) return blocked;
          break;
        }
        if (agent?.text !== replies[index]) return blocked;
        // Project only validated fields. Ignore transcript previews and unrelated metadata.
        clean.push({
          id: turn.id, status: "completed", items: [
            { type: "userMessage", content: [{ type: "text", text: messages[index] }] },
            { type: "agentMessage", text: replies[index] },
          ],
        });
      }
      // An older view must not reopen a turn already seen in a newer snapshot.
      if (!idle || clean.length < dispatched || clean.length < observed.length) {
        if (++polls >= attempts) return unknown;
        await bounded(() => wait(6000));
        continue;
      }
      if (clean.length === 2) {
        return { status: "complete", receipt: {
          listing: { id: threadId, projectId, kind: "chatgpt", status: "idle" },
          thread: { id: threadId, kind: "chatgpt", status: { type: "idle" } },
          turns: clean.reverse(),
        } };
      }
      // The latest read is also the preflight for the next send. Advance before the
      // call so even a dropped acknowledgement cannot cause a second delivery.
      polls = 0;
      dispatched = clean.length + 1;
      if (await bounded(() => send(messages[dispatched - 1])) !== true) return unknown;
    }
  } catch {
    return dispatched ? unknown : blocked;
  }
}
