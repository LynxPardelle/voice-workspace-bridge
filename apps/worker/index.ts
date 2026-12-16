import type { Bridge } from "../../packages/core/bridge.js";

export function tick(bridge: Bridge, hostId: string) {
  const claim = bridge.claim(hostId);
  if (!claim) return;
  bridge.accept(claim);
  return bridge.execute(claim);
}
