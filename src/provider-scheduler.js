/** Rank providers by live queue depth; configured order breaks ties. */
export function rankProvidersByLoad(providers, pendingByProvider = {}, excluded = new Set()) {
  return providers
    .map((bot, priority) => ({ bot, priority, pending: Number(pendingByProvider[bot] || 0) }))
    .filter(item => !excluded.has(item.bot))
    .sort((a, b) => a.pending - b.pending || a.priority - b.priority)
    .map(item => item.bot);
}
