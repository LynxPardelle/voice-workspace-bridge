// Offline planning only. See docs/COSTS.md for assumptions, units and exclusions.
const scenarios = [
  { daily: 10, storageGB: 0.10, logsGB: 0.10 },
  { daily: 50, storageGB: 0.25, logsGB: 0.50 },
  { daily: 200, storageGB: 1, logsGB: 2 },
];

function usd({ daily, storageGB, logsGB }, hosts, volume) {
  const operations = daily * 30 * volume;
  const lambda = 4 * operations * (0.2 / 1e6 + 0.25 * 0.3 * 0.0000166667);
  const sqs = (129600 * hosts + 6 * operations) * 0.40 / 1e6;
  const writes = (43200 * hosts + 10 * operations) * 0.625 / 1e6;
  const reads = 20 * operations * 0.125 / 1e6;
  const storage = storageGB * volume * 0.25;
  const logs = logsGB * volume * (0.50 + 0.03);
  return (lambda + sqs + writes + reads + storage + logs + 1).toFixed(2);
}

console.table(scenarios.map(scenario => ({
  dailyOperations: scenario.daily,
  oneHostUSD: usd(scenario, 1, 1),
  fiveHostsSharedUSD: usd(scenario, 5, 1),
  fiveHostsFullUSD: usd(scenario, 5, 5),
})));
