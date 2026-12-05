import type { SchedulerConfig, User } from '../types.js';
import type { PrototypeStore } from './store.js';

/**
 * BA Mục 3.2, F03, F09 — Periodic Cron Scheduler for automated:
 * 1. Optional Hub branch directory sync (GET /api/branches)
 * 2. Google Business Profile sync (batchGetReviews 50 locations/call or listReviews)
 * 3. Optional auto-push to A25 Hotel Hub endpoint with reconciliation
 * 4. Automated Retention TTL purge when allowLongTermStorage = false
 */
export class SchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(private readonly store: PrototypeStore) {}

  public applySchedule(): void {
    this.stop();
    const cfg = this.store.schedulerConfig;
    if (!cfg.enabled) return;

    const mins = Math.min(1440, Math.max(15, Number(cfg.intervalMinutes) || 60));
    this.timer = setInterval(() => {
      void this.runCycleNow(null);
    }, mins * 60 * 1000);
    // Do not block Node process shutdown in tests
    if (this.timer.unref) this.timer.unref();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public updateConfig(
    patch: Partial<
      Pick<
        SchedulerConfig,
        | 'enabled'
        | 'intervalMinutes'
        | 'useBatchGetReviews'
        | 'syncBranchesBeforePull'
        | 'autoPushHubAfterPull'
        | 'autoPurgeExpired'
      >
    >,
    actor: User
  ): SchedulerConfig {
    const cfg = this.store.schedulerConfig;
    if (typeof patch.enabled === 'boolean') cfg.enabled = patch.enabled;
    if (patch.intervalMinutes !== undefined) {
      const mins = Math.round(Number(patch.intervalMinutes));
      if (!Number.isFinite(mins) || mins < 15 || mins > 1440) {
        throw new Error('Chu kỳ chạy tự động phải từ 15 phút đến 1440 phút (24 giờ).');
      }
      cfg.intervalMinutes = mins;
    }
    if (typeof patch.useBatchGetReviews === 'boolean') cfg.useBatchGetReviews = patch.useBatchGetReviews;
    if (typeof patch.syncBranchesBeforePull === 'boolean') {
      cfg.syncBranchesBeforePull = patch.syncBranchesBeforePull;
    }
    if (typeof patch.autoPushHubAfterPull === 'boolean') {
      cfg.autoPushHubAfterPull = patch.autoPushHubAfterPull;
    }
    if (typeof patch.autoPurgeExpired === 'boolean') cfg.autoPurgeExpired = patch.autoPurgeExpired;

    this.applySchedule();

    this.store.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'SCHEDULER_CONFIG_UPDATED',
      entityType: 'SCHEDULER',
      entityId: 'cron',
      beforeData: null,
      afterData: {
        enabled: cfg.enabled,
        intervalMinutes: cfg.intervalMinutes,
        useBatchGetReviews: cfg.useBatchGetReviews,
        syncBranchesBeforePull: cfg.syncBranchesBeforePull,
        autoPushHubAfterPull: cfg.autoPushHubAfterPull,
        autoPurgeExpired: cfg.autoPurgeExpired,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    this.store.persistChanges();
    return cfg;
  }

  public async runCycleNow(actor: User | null): Promise<{
    startedAt: string;
    finishedAt: string;
    status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
    summary: string;
    branchesAdded: number;
    fetchedCount: number;
    insertedCount: number;
    updatedCount: number;
    hubDeliveryStatus: string | null;
    purgedRawPayloads: number;
    purgedReviews: number;
  }> {
    if (this.isRunning) {
      throw new Error('Một chu kỳ đồng bộ tự động đang chạy. Vui lòng đợi hoàn tất.');
    }
    this.isRunning = true;
    const cfg = this.store.schedulerConfig;
    const startedAt = new Date().toISOString();
    cfg.lastRunStatus = 'RUNNING';

    let branchesAdded = 0;
    let fetchedCount = 0;
    let insertedCount = 0;
    let updatedCount = 0;
    let errorCount = 0;
    let hubDeliveryStatus: string | null = null;
    let purgedRawPayloads = 0;
    let purgedReviews = 0;
    const notes: string[] = [];

    try {
      // 1. Optional Hub branch directory sync
      if (cfg.syncBranchesBeforePull) {
        try {
          const { sourceUrl, branches } = await this.store.hubSync.fetchBranchesFromHub();
          const bRes = this.store.syncBranchesFromHubList(branches, actor, {
            source: 'HUB_API',
            sourceUrl,
          });
          branchesAdded = bRes.created;
          notes.push(`Hub branches: +${bRes.created} mới`);
        } catch (err) {
          errorCount++;
          notes.push(`Hub branches lỗi: ${(err as Error).message.slice(0, 80)}`);
        }
      }

      // 2. Pull Google Business Profile reviews
      if (cfg.useBatchGetReviews) {
        const batch = await this.store.syncBatchReviews({
          triggerType: actor ? 'MANUAL' : 'SCHEDULED',
          actor,
        });
        fetchedCount = batch.fetchedCount;
        insertedCount = batch.insertedCount;
        updatedCount = batch.updatedCount;
        errorCount += batch.errorCount;
        notes.push(
          `batchGetReviews (${batch.batchApiCalls} req / ${batch.totalLocations} KS): +${batch.insertedCount} mới, ${batch.updatedCount} cập nhật`
        );
      } else {
        for (const loc of this.store.googleLocations) {
          const j = await this.store.syncLocationReviews(
            loc.id,
            actor ? 'MANUAL' : 'SCHEDULED',
            actor,
            { incremental: true }
          );
          fetchedCount += j.fetchedCount;
          insertedCount += j.insertedCount;
          updatedCount += j.updatedCount;
          if (j.status === 'FAILED') errorCount++;
        }
        notes.push(`listReviews: +${insertedCount} mới, ${updatedCount} cập nhật`);
      }

      // 3. Optional Auto-Push to A25 Hub
      if (cfg.autoPushHubAfterPull && this.store.hubSync.getPublicConfig().webhookUrl && this.store.reviews.length > 0) {
        try {
          const dlv = await this.store.hubSync.pushReviews(this.store, this.store.reviews, actor);
          hubDeliveryStatus = dlv.status;
          if (dlv.status !== 'SUCCESS') errorCount++;
          notes.push(`Hub push: ${dlv.status} (${dlv.acceptedCount ?? 0}/${dlv.sentCount})`);
        } catch (err) {
          hubDeliveryStatus = 'FAILED';
          errorCount++;
          notes.push(`Hub push lỗi: ${(err as Error).message.slice(0, 80)}`);
        }
      }

      // 4. Optional Retention TTL Auto-Purge
      if (cfg.autoPurgeExpired) {
        const purge = await this.store.runRetentionPurge(actor);
        purgedRawPayloads = purge.purgedRawPayloads;
        purgedReviews = purge.purgedReviews;
        if (purgedRawPayloads > 0 || purgedReviews > 0) {
          notes.push(`TTL purge: -${purgedRawPayloads} raw, -${purgedReviews} review hết hạn`);
        }
      }

      const finishedAt = new Date().toISOString();
      const status: 'SUCCESS' | 'PARTIAL' | 'FAILED' =
        errorCount === 0 ? 'SUCCESS' : fetchedCount > 0 || branchesAdded > 0 ? 'PARTIAL' : 'FAILED';
      const summary = notes.join(' • ');

      cfg.lastRunAt = finishedAt;
      cfg.lastRunStatus = status;
      cfg.lastRunSummary = summary;
      this.store.persistChanges();

      return {
        startedAt,
        finishedAt,
        status,
        summary,
        branchesAdded,
        fetchedCount,
        insertedCount,
        updatedCount,
        hubDeliveryStatus,
        purgedRawPayloads,
        purgedReviews,
      };
    } finally {
      this.isRunning = false;
    }
  }
}
