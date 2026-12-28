import type { SampleResult } from "./types";

export const FALLBACK_SAMPLE_RFC: SampleResult = {
  title: "RFC-042: Adaptive Write-Ahead Compaction for Event Ledger",
  origin: "ai_human_edited",
  markdown: `# RFC-042: Adaptive Write-Ahead Compaction for Event Ledger

Status: Draft

## Executive Summary

In today's rapidly evolving cloud-native infrastructure landscape, our event ledger faces unprecedented tail-latency spikes during nightly compaction windows. This comprehensive proposal introduces a robust, seamlessly integrated adaptive compaction scheduler designed to unlock predictable p99 performance while maintaining ironclad durability guarantees.

**Why This Matters:** Without proactive backpressure, background SSTable merges saturate NVMe write bandwidth and starve foreground append RPCs.

- **Predictable Tail Latency:** Smooths p99 append latency from 148 ms down to under 22 ms during peak ingestion.
- **Zero-Downtime Rollout:** Leverages feature-flagged shard migration so teams can adopt incrementally with confidence.
- **Resource Efficiency:** Dynamically throttles merge threads based on live queue depth and WAL pressure.

## Storage Layout & Write Path

Each partition appends serialized \`EventEnvelope\` frames to a 64 MiB active WAL segment before updating the in-memory memtable. Once the memtable crosses 32 MiB, the flush worker freezes it and writes an immutable Level-0 SSTable using \`fdatasync\` on segment close.

\`\`\`go
type CompactionBudget struct {
    MaxWriteBytesPerSec int64
    L0TriggerFiles      int
    ReserveForeground   float64 // fraction of measured NVMe bandwidth kept for appends
}

func (b CompactionBudget) AllowedMergeRate(measuredBytesPerSec int64, l0Count int) int64 {
    if l0Count >= b.L0TriggerFiles*2 {
        return int64(float64(measuredBytesPerSec) * 0.65)
    }
    available := float64(measuredBytesPerSec) * (1.0 - b.ReserveForeground)
    return min(b.MaxWriteBytesPerSec, int64(available))
}
\`\`\`

Under sustained 45,000 events/sec per shard, L0 builds 6 files per minute. The current static cap of 120 MiB/s either falls behind during bursts or consumes 70% of the disk's write IOPS on smaller \`i3en.large\` instances.

## Adaptive Pacing Algorithm

It is worth noting that a purely reactive throttle can oscillate when bursty producers pause between micro-batches. In order to address this challenge, we propose a dual-loop controller that holistically balances foreground SLA headroom with backlog burn-down.

| Signal | Sample Window | Target Threshold | Action |
|---|---|---|---|
| Append p99 latency | 5 s rolling | > 25 ms | Cut merge rate by 25% |
| L0 file count | 1 s gauge | >= 12 files | Raise merge floor to 80 MiB/s |
| WAL disk usage | 10 s gauge | > 75% quota | Bypass throttle until < 60% |

**Graceful Degradation:** Furthermore, it is important to note that if telemetry scrapes stall for more than 15 seconds, the controller seamlessly falls back to the conservative 90 MiB/s static ceiling rather than risking unbounded space amplification.

## Rollout Plan & Metrics

We will shadow-score the controller on \`staging-ledger-us-west\` for 72 hours, emitting \`ledger_compaction_budget_bytes\` and \`ledger_append_p99_ms\` alongside the existing static limiter. Production enablement starts on 2 canary shards (4% of write traffic) with automated rollback if p99 exceeds 35 ms for 3 consecutive minutes or L0 count exceeds 20 files.

## Key Takeaways

Ultimately, adaptive compaction empowers our storage platform to scale gracefully under unpredictable workload spikes. By harmoniously aligning merge throughput with real-time foreground demand, this initiative delivers measurable latency wins while preserving full operational simplicity.
`,
};
