import crypto from 'node:crypto';
import type { AlertCategory, AlertConfig, OperationalAlert } from '../types.js';

export interface PersistedAlertState {
  enabled: boolean;
  webhookUrl: string;
  webhookSecret: string;
  notifyOnSyncFailure: boolean;
  notifyOnAuthOrQuota: boolean;
  notifyOnHubFailure: boolean;
}

/**
 * BA Mục 2.1 #7 & Mục 4 Bước 7 — Dịch vụ cảnh báo vận hành chủ động cho đội PCNTT
 * Khi Cron/OAuth/Quota 0 QPM/Hub gặp sự cố, ghi bản ghi operational_alerts (PostgreSQL)
 * và tự động đẩy JSON webhook (Slack/Telegram/Teams/Custom) kèm chữ ký HMAC-SHA256.
 */
export class AlertService {
  private enabled = false;
  private webhookUrl = '';
  private webhookSecret = '';
  private notifyOnSyncFailure = true;
  private notifyOnAuthOrQuota = true;
  private notifyOnHubFailure = true;

  public getPublicConfig(): AlertConfig {
    return {
      enabled: this.enabled,
      webhookUrl: this.webhookUrl,
      hasWebhookSecret: Boolean(this.webhookSecret),
      notifyOnSyncFailure: this.notifyOnSyncFailure,
      notifyOnAuthOrQuota: this.notifyOnAuthOrQuota,
      notifyOnHubFailure: this.notifyOnHubFailure,
    };
  }

  public updateConfig(patch: {
    enabled?: boolean;
    webhookUrl?: string;
    webhookSecret?: string;
    notifyOnSyncFailure?: boolean;
    notifyOnAuthOrQuota?: boolean;
    notifyOnHubFailure?: boolean;
  }): AlertConfig {
    if (typeof patch.enabled === 'boolean') this.enabled = patch.enabled;
    if (patch.webhookUrl !== undefined) this.webhookUrl = patch.webhookUrl.trim();
    if (patch.webhookSecret !== undefined && patch.webhookSecret.trim() !== '') {
      this.webhookSecret = patch.webhookSecret.trim();
    }
    if (typeof patch.notifyOnSyncFailure === 'boolean') {
      this.notifyOnSyncFailure = patch.notifyOnSyncFailure;
    }
    if (typeof patch.notifyOnAuthOrQuota === 'boolean') {
      this.notifyOnAuthOrQuota = patch.notifyOnAuthOrQuota;
    }
    if (typeof patch.notifyOnHubFailure === 'boolean') {
      this.notifyOnHubFailure = patch.notifyOnHubFailure;
    }
    return this.getPublicConfig();
  }

  public exportPersistedState(): PersistedAlertState {
    return {
      enabled: this.enabled,
      webhookUrl: this.webhookUrl,
      webhookSecret: this.webhookSecret,
      notifyOnSyncFailure: this.notifyOnSyncFailure,
      notifyOnAuthOrQuota: this.notifyOnAuthOrQuota,
      notifyOnHubFailure: this.notifyOnHubFailure,
    };
  }

  public importPersistedState(state: Partial<PersistedAlertState> | null): void {
    if (!state) return;
    if (typeof state.enabled === 'boolean') this.enabled = state.enabled;
    if (typeof state.webhookUrl === 'string') this.webhookUrl = state.webhookUrl;
    if (typeof state.webhookSecret === 'string') this.webhookSecret = state.webhookSecret;
    if (typeof state.notifyOnSyncFailure === 'boolean') this.notifyOnSyncFailure = state.notifyOnSyncFailure;
    if (typeof state.notifyOnAuthOrQuota === 'boolean') this.notifyOnAuthOrQuota = state.notifyOnAuthOrQuota;
    if (typeof state.notifyOnHubFailure === 'boolean') this.notifyOnHubFailure = state.notifyOnHubFailure;
  }

  private shouldDispatchWebhook(category: AlertCategory): boolean {
    if (!this.enabled || !this.webhookUrl) return false;
    if (category === 'TEST_ALERT') return true;
    if (category === 'OAUTH_ERROR' || category === 'QUOTA_ZERO_OR_429') return this.notifyOnAuthOrQuota;
    if (category === 'HUB_DELIVERY_FAILED') return this.notifyOnHubFailure;
    return this.notifyOnSyncFailure;
  }

  public async dispatchAlert(params: {
    category: AlertCategory;
    severity: 'WARNING' | 'CRITICAL';
    title: string;
    message: string;
    entityRef?: string | null;
  }): Promise<OperationalAlert> {
    const alert: OperationalAlert = {
      id: `alt-${crypto.randomUUID().slice(0, 10)}`,
      category: params.category,
      severity: params.severity,
      title: params.title,
      message: params.message,
      entityRef: params.entityRef ?? null,
      status: 'OPEN',
      webhookDispatched: false,
      createdAt: new Date().toISOString(),
      acknowledgedAt: null,
      acknowledgedBy: null,
    };

    if (this.shouldDispatchWebhook(params.category)) {
      const payload = {
        service: 'A25_GBP_CONNECTOR',
        alertId: alert.id,
        category: alert.category,
        severity: alert.severity,
        title: alert.title,
        message: alert.message,
        entityRef: alert.entityRef,
        text: `[A25 GBP Connector - ${alert.severity}] ${alert.title}: ${alert.message}`,
        timestamp: alert.createdAt,
      };
      const bodyStr = JSON.stringify(payload);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-A25-Alert-Id': alert.id,
        'X-A25-Alert-Category': alert.category,
      };
      if (this.webhookSecret) {
        const sig = crypto.createHmac('sha256', this.webhookSecret).update(bodyStr).digest('hex');
        headers['X-A25-Signature'] = `sha256=${sig}`;
      }
      try {
        const res = await fetch(this.webhookUrl, {
          method: 'POST',
          headers,
          body: bodyStr,
        });
        alert.webhookDispatched = res.ok;
      } catch {
        alert.webhookDispatched = false;
      }
    }

    return alert;
  }
}
