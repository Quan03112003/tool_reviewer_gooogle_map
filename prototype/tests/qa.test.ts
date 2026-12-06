import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../server/index.js';
import { PrototypeStore } from '../server/services/store.js';
import { DEFAULT_PROTOTYPE_PASSWORD } from '../server/services/authService.js';
import { encryptJsonSecret, decryptJsonSecret } from '../server/db/postgresRepository.js';
import { GbpAdapter, GbpApiError } from '../server/adapters/gbpAdapter.js';
import type {
  GbpAccount,
  GbpBatchGetReviewsResponse,
  GbpListReviewsResponse,
  GbpLocation,
  GbpReview,
  GbpStarRating,
} from '../server/types.js';

/**
 * Test-only in-memory GbpAdapter double — lives EXCLUSIVELY in tests/qa.test.ts
 * (NEVER included in production server/ or src/ runtime code).
 */
class TestFakeGbpAdapter implements GbpAdapter {
  public failureCode: number | null = null;
  public locationsByConn = new Map<string, GbpLocation[]>();
  public reviewsByLocName = new Map<string, GbpReview[]>();

  async listAccounts(connectionId: string): Promise<GbpAccount[]> {
    const locs = this.locationsByConn.get(connectionId) ?? [];
    const accIds = Array.from(new Set(locs.map((l) => l.accountId)));
    return accIds.map((accountId) => ({
      name: `accounts/${accountId}`,
      accountId,
      accountName: `A25 Test Account ${accountId}`,
      type: 'LOCATION_GROUP',
    }));
  }

  async listLocations(connectionId: string, accountId: string): Promise<GbpLocation[]> {
    return (this.locationsByConn.get(connectionId) ?? []).filter((l) => l.accountId === accountId);
  }

  async listReviews(params: {
    connectionId: string;
    locationResourceName: string;
    pageSize?: number;
    pageToken?: string;
  }): Promise<GbpListReviewsResponse> {
    if (this.failureCode) {
      throw new GbpApiError(this.failureCode, 'TEST_SIMULATED_ERROR', `Simulated HTTP ${this.failureCode}`);
    }
    const all = this.reviewsByLocName.get(params.locationResourceName) ?? [];
    const size = Math.min(Math.max(params.pageSize ?? 50, 1), 50);
    const offset = params.pageToken ? Number(params.pageToken) || 0 : 0;
    const slice = all.slice(offset, offset + size);
    const nextPageToken = offset + size < all.length ? String(offset + size) : undefined;
    const payload = {
      reviews: slice,
      averageRating: 4.1,
      totalReviewCount: all.length,
      ...(nextPageToken ? { nextPageToken } : {}),
    };
    return {
      reviews: slice,
      averageRating: 4.1,
      totalReviewCount: all.length,
      nextPageToken,
      rawPayload: payload,
      httpStatus: 200,
    };
  }

  async batchGetReviews(params: {
    connectionId: string;
    accountId: string;
    locationNames: string[];
    pageSize?: number;
    pageToken?: string;
  }): Promise<GbpBatchGetReviewsResponse> {
    if (this.failureCode) {
      throw new GbpApiError(this.failureCode, 'TEST_SIMULATED_ERROR', `Simulated HTTP ${this.failureCode}`);
    }
    if (params.locationNames.length > 50) {
      throw new GbpApiError(400, 'INVALID_ARGUMENT', 'Exceeds 50 locationNames limit');
    }
    const allItems: Array<{ locationName: string; review: GbpReview }> = [];
    for (const locName of params.locationNames) {
      for (const rev of this.reviewsByLocName.get(locName) ?? []) {
        allItems.push({ locationName: locName, review: rev });
      }
    }
    const size = Math.min(Math.max(params.pageSize ?? 50, 1), 50);
    const offset = params.pageToken ? Number(params.pageToken) || 0 : 0;
    const slice = allItems.slice(offset, offset + size);
    const nextPageToken = offset + size < allItems.length ? String(offset + size) : undefined;
    const payload = { locationReviews: slice, ...(nextPageToken ? { nextPageToken } : {}) };
    return { locationReviews: slice, nextPageToken, rawPayload: payload, httpStatus: 200 };
  }
}

interface TestResult {
  name: string;
  passed: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.push({ name, passed: false, detail: (err as Error).message });
    console.error(`  [FAIL] ${name}: ${(err as Error).message}`);
  }
}

async function apiJson(
  baseUrl: string,
  path: string,
  opts?: { method?: string; token?: string; body?: unknown }
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts?.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  console.log('\n=== A25 GBP CONNECTOR — PRODUCTION CLEAN QA TEST SUITE ===\n');

  const testAdapter = new TestFakeGbpAdapter();
  const store = new PrototypeStore(testAdapter, undefined, { databaseUrl: null });
  const { app, scheduler } = await createApp(store);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  // Mock A25 Hub & Alert webhook HTTP server strictly inside test harness
  let hubMode: 'PARTIAL_ONCE' | 'SUCCESS' = 'PARTIAL_ONCE';
  let lastHubAuthHeader = '';
  let lastHubSignature = '';
  let lastHubPayload: any = null;
  const hubSecret = 'a25-hub-qa-secret-token-2026';
  const alertSecret = 'a25-alert-qa-secret-2026';
  let alertWebhookHits = 0;
  let lastAlertSignatureValid = false;

  const mockHubServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/api/branches' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'hub-br-999',
                code: 'HN-TEST99',
                name: '99 Phố Kiểm Thử',
                address: '99 Phố Kiểm Thử, Hoàn Kiếm, Hà Nội',
                region: 'Hà Nội',
                latitude: 21.0285,
                longitude: 105.8542,
              },
              {
                id: 'hub-other',
                code: 'OTHER',
                name: 'Kho tổng không phải khách sạn',
              },
            ],
          })
        );
        return;
      }

      if (req.url === '/api/ingest' && req.method === 'POST') {
        lastHubAuthHeader = String(req.headers.authorization || '');
        lastHubSignature = String(req.headers['x-a25-signature'] || '');
        const reqTs = String(req.headers['x-a25-timestamp'] || '');
        lastHubPayload = JSON.parse(rawBody || '{}');

        const expectedSig = `sha256=${crypto.createHmac('sha256', hubSecret).update(`${reqTs}.${rawBody}`).digest('hex')}`;
        if (lastHubSignature !== expectedSig) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid HMAC signature' }));
          return;
        }

        const items: any[] = Array.isArray(lastHubPayload?.items) ? lastHubPayload.items : [];
        if (hubMode === 'PARTIAL_ONCE' && items.length >= 2) {
          hubMode = 'SUCCESS';
          const failedId = items[0].googleReviewId;
          res.writeHead(207, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              acceptedCount: items.length - 1,
              failedReviewIds: [failedId],
              message: '1 review temporarily rejected for retry test',
            })
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ acceptedCount: items.length, failedReviewIds: [] }));
        return;
      }

      if (req.url === '/api/alert-hook' && req.method === 'POST') {
        alertWebhookHits++;
        const sig = String(req.headers['x-a25-signature'] || '');
        const expected = `sha256=${crypto.createHmac('sha256', alertSecret).update(rawBody).digest('hex')}`;
        lastAlertSignatureValid = sig === expected;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => mockHubServer.listen(0, '127.0.0.1', resolve));
  const hubPort = (mockHubServer.address() as { port: number }).port;
  const mockHubBase = `http://127.0.0.1:${hubPort}`;

  let adminToken = '';
  let operatorToken = '';
  let auditorToken = '';

  try {
    await runTest('1. Zero mock data on clean boot + AES-256-GCM encryption round-trip', async () => {
      assert.equal(store.hotels.length, 0, 'Production boot must have 0 mock hotels');
      assert.equal(store.googleConnections.length, 0, 'Production boot must have 0 mock Google connections');
      assert.equal(store.googleLocations.length, 0, 'Production boot must have 0 mock Google locations');
      assert.equal(store.reviews.length, 0, 'Production boot must have 0 mock reviews');
      assert.equal(store.googleAuth.getMode(), 'REAL');

      const secret = { refreshToken: 'refresh_token_super_secret_a25_2026' };
      const encrypted = encryptJsonSecret(secret);
      assert.equal(encrypted.includes('refresh_token_super_secret_a25_2026'), false);
      assert.deepEqual(decryptJsonSecret(encrypted), secret);
    });

    await runTest('2. Unauthenticated 401; login/logout revocation; 3-role PCNTT RBAC', async () => {
      const unauth = await apiJson(baseUrl, '/api/overview');
      assert.equal(unauth.status, 401);

      const loginAdmin = await apiJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'admin.it@a25hotels.vn', password: DEFAULT_PROTOTYPE_PASSWORD },
      });
      assert.equal(loginAdmin.status, 200);
      adminToken = loginAdmin.data.token;

      const loginOp = await apiJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'operator.pcntt@a25hotels.vn', password: DEFAULT_PROTOTYPE_PASSWORD },
      });
      assert.equal(loginOp.status, 200);
      operatorToken = loginOp.data.token;

      const loginAud = await apiJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'auditor.a25@a25hotels.vn', password: DEFAULT_PROTOTYPE_PASSWORD },
      });
      assert.equal(loginAud.status, 200);
      auditorToken = loginAud.data.token;

      // Logout revokes token immediately
      const tempLogin = await apiJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'auditor.a25@a25hotels.vn', password: DEFAULT_PROTOTYPE_PASSWORD },
      });
      await apiJson(baseUrl, '/api/auth/logout', { method: 'POST', token: tempLogin.data.token });
      const afterLogout = await apiJson(baseUrl, '/api/auth/me', { token: tempLogin.data.token });
      assert.equal(afterLogout.status, 401);

      // RBAC checks
      const audPolicy = await apiJson(baseUrl, '/api/policy', {
        method: 'PATCH',
        token: auditorToken,
        body: { allowAiProcessing: true },
      });
      assert.equal(audPolicy.status, 403);
      const opGoogleCfg = await apiJson(baseUrl, '/api/google-config', {
        method: 'POST',
        token: operatorToken,
        body: { clientId: 'test' },
      });
      assert.equal(opGoogleCfg.status, 403);
    });

    await runTest('3. Multi-Account Google OAuth 2.0 discovery & isolated disconnect (60+ locations across 2 accounts)', async () => {
      // Register 2 simultaneous Google OAuth accounts & seed 55 locations on acc1 + 5 locations on acc2 -> tests >50 chunking!
      const reg1 = store.googleAuth.registerAuthorizedAccount({
        email: 'gbp.mienbac@a25hotels.vn',
        label: 'Cụm Miền Bắc',
        accessToken: 'tok-bac',
        refreshToken: 'ref-bac',
        expiresInSec: 3600,
      });
      const reg2 = store.googleAuth.registerAuthorizedAccount({
        email: 'gbp.miennam@a25hotels.vn',
        label: 'Cụm Miền Nam',
        accessToken: 'tok-nam',
        refreshToken: 'ref-nam',
        expiresInSec: 3600,
      });
      store.upsertGoogleConnection({ connectionId: reg1.connectionId, email: reg1.email, label: reg1.label, accountId: 'acc-bac' });
      store.upsertGoogleConnection({ connectionId: reg2.connectionId, email: reg2.email, label: reg2.label, accountId: 'acc-nam' });

      const locs1: GbpLocation[] = [];
      for (let i = 1; i <= 55; i++) {
        const name = `accounts/acc-bac/locations/loc-bac-${i}`;
        locs1.push({
          name,
          accountId: 'acc-bac',
          locationId: `loc-bac-${i}`,
          title: `A25 Hotel Bắc ${i}`,
          storeCode: `HN-${String(i).padStart(2, '0')}`,
          address: `${i} Phố Hà Nội, Hà Nội`,
          latitude: 21.0285,
          longitude: 105.8542,
          isVerified: true,
        });
        testAdapter.reviewsByLocName.set(name, [
          {
            name: `${name}/reviews/rev-bac-${i}`,
            reviewId: `rev-bac-${i}`,
            reviewer: { displayName: `Khách Bắc ${i}`, isAnonymous: false },
            starRating: (i % 5 === 0 ? 'TWO' : 'FIVE') as GbpStarRating,
            comment: i % 5 === 0 ? 'Phòng hơi ồn.' : 'Phòng sạch sẽ, nhân viên thân thiện.',
            createTime: '2026-12-01T10:00:00Z',
            updateTime: '2026-12-01T10:00:00Z',
          },
        ]);
      }
      const locs2: GbpLocation[] = [];
      for (let i = 1; i <= 5; i++) {
        const name = `accounts/acc-nam/locations/loc-nam-${i}`;
        locs2.push({
          name,
          accountId: 'acc-nam',
          locationId: `loc-nam-${i}`,
          title: `A25 Hotel Nam ${i}`,
          storeCode: `HCM-${String(i).padStart(2, '0')}`,
          address: `${i} Quận 1, TP. Hồ Chí Minh`,
          latitude: 10.7769,
          longitude: 106.7009,
          isVerified: true,
        });
        testAdapter.reviewsByLocName.set(name, [
          {
            name: `${name}/reviews/rev-nam-${i}`,
            reviewId: `rev-nam-${i}`,
            reviewer: { displayName: `Khách Nam ${i}`, isAnonymous: false },
            starRating: 'FOUR',
            comment: 'Vị trí trung tâm thuận tiện.',
            createTime: '2026-12-02T10:00:00Z',
            updateTime: '2026-12-02T10:00:00Z',
          },
        ]);
      }

      testAdapter.locationsByConn.set(reg1.connectionId, locs1);
      testAdapter.locationsByConn.set(reg2.connectionId, locs2);

      const d1 = await apiJson(baseUrl, `/api/google-connections/${reg1.connectionId}/discover`, {
        method: 'POST',
        token: operatorToken,
      });
      const d2 = await apiJson(baseUrl, `/api/google-connections/${reg2.connectionId}/discover`, {
        method: 'POST',
        token: operatorToken,
      });
      assert.equal(d1.status, 200);
      assert.equal(d2.status, 200);
      assert.equal(store.googleLocations.length, 60);

      // Register & disconnect a 3rd account without affecting accounts 1 & 2
      const reg3 = store.googleAuth.registerAuthorizedAccount({
        email: 'gbp.danang@a25hotels.vn',
        label: 'Cụm Đà Nẵng',
        accessToken: 'tok-dn',
        refreshToken: 'ref-dn',
      });
      store.upsertGoogleConnection({ connectionId: reg3.connectionId, email: reg3.email, label: reg3.label });
      const rev = await apiJson(baseUrl, `/api/google-connections/${reg3.connectionId}/disconnect`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(rev.status, 200);
      assert.equal(store.googleConnections.filter((c) => c.status === 'ACTIVE').length, 2);
    });

    await runTest('4. Policy Gate safe defaults + batchGetReviews 50-location chunking & deduplication', async () => {
      const polRes = await apiJson(baseUrl, '/api/policy', { token: adminToken });
      assert.equal(polRes.data.policy.allowRawPayloadStorage, false);
      assert.equal(polRes.data.policy.allowLongTermStorage, false);
      assert.equal(polRes.data.policy.allowRevisionHistory, false);
      assert.equal(polRes.data.policy.allowAiProcessing, false);
      assert.equal(polRes.data.policy.allowHistoricalMetrics, false);

      const batchRes = await apiJson(baseUrl, '/api/sync/batch', { method: 'POST', token: operatorToken, body: {} });
      assert.equal(batchRes.status, 200);
      assert.equal(batchRes.data.totalLocations, 60);
      assert.ok(batchRes.data.batchApiCalls >= 3, '55 locations (2 chunks) + 5 locations (1 chunk) = >=3 batch calls');
      assert.equal(store.rawPayloads.length, 0);
      assert.equal(store.reviewAnalyses.length, 0);
      assert.equal(store.reviews.length, 60);

      // Deduplication on repeat sync
      const batchAgain = await apiJson(baseUrl, '/api/sync/batch', { method: 'POST', token: operatorToken, body: {} });
      assert.equal(batchAgain.data.insertedCount, 0);
    });

    await runTest('5. Policy Gate approval guard, 2-layer storage + AI + Revision + TTL Auto-Purge', async () => {
      const blocked = await apiJson(baseUrl, '/api/policy', {
        method: 'PATCH',
        token: adminToken,
        body: { allowLongTermStorage: true },
      });
      assert.equal(blocked.status, 400);

      await apiJson(baseUrl, '/api/policy', {
        method: 'PATCH',
        token: adminToken,
        body: {
          allowRawPayloadStorage: true,
          allowAiProcessing: true,
          allowRevisionHistory: true,
          retentionDays: 15,
        },
      });

      // Add a new review in testAdapter and sync 1 location -> must write rawPayload & AI analysis
      const firstLoc = store.googleLocations[0];
      const list = testAdapter.reviewsByLocName.get(firstLoc.locationResourceName) ?? [];
      list.unshift({
        name: `${firstLoc.locationResourceName}/reviews/rev-qa-ai-1`,
        reviewId: 'rev-qa-ai-1',
        reviewer: { displayName: 'Khách phản ánh điều hòa', isAnonymous: false },
        starRating: 'ONE',
        comment: 'Điều hòa không mát và phòng có mùi ẩm mốc.',
        createTime: '2026-12-03T10:00:00Z',
        updateTime: '2026-12-03T10:00:00Z',
      });
      testAdapter.reviewsByLocName.set(firstLoc.locationResourceName, list);

      await apiJson(baseUrl, `/api/hotels/${firstLoc.hotelId}/sync`, { method: 'POST', token: operatorToken, body: {} });
      assert.ok(store.rawPayloads.length > 0);
      assert.ok(store.reviewAnalyses.length > 0);

      // Simulate customer edit -> must record revision history
      list[0].starRating = 'THREE';
      list[0].comment = 'Khách sạn đã sửa xong điều hòa.';
      list[0].updateTime = '2026-12-04T09:00:00Z';
      await apiJson(baseUrl, `/api/hotels/${firstLoc.hotelId}/sync`, { method: 'POST', token: operatorToken, body: {} });
      assert.ok(store.reviewRevisions.length > 0);

      // Force-expire review + rawPayload -> TTL purge must delete them
      const targetRev = store.reviews.find((r) => r.googleReviewId === 'rev-qa-ai-1')!;
      targetRev.googleCacheExpiresAt = new Date(Date.now() - 60_000).toISOString();
      store.rawPayloads[0].expiresAt = new Date(Date.now() - 60_000).toISOString();
      const purgeRes = await apiJson(baseUrl, '/api/policy/run-purge', { method: 'POST', token: operatorToken });
      assert.ok(purgeRes.data.purgedReviews >= 1);
      assert.ok(purgeRes.data.purgedRawPayloads >= 1);

      // Approval ref unlocks long-term storage
      const okLong = await apiJson(baseUrl, '/api/policy', {
        method: 'PATCH',
        token: adminToken,
        body: { allowLongTermStorage: true, googleWrittenApprovalRef: 'GBP-APPROVAL-2026-A25' },
      });
      assert.equal(okLong.status, 200);
    });

    await runTest('6. A25 Hub 2-way Sync: Branches (lat/lng, skip OTHER) + Push + Partial Reconciliation + Retry', async () => {
      await apiJson(baseUrl, '/api/hub/config', {
        method: 'POST',
        token: operatorToken,
        body: {
          enabled: true,
          hubBaseUrl: mockHubBase,
          hubBranchesUrl: `${mockHubBase}/api/branches`,
          webhookUrl: `${mockHubBase}/api/ingest`,
          authType: 'BEARER',
          secretToken: hubSecret,
          autoPushOnSync: false,
        },
      });

      const syncBr = await apiJson(baseUrl, '/api/hub/sync-branches', { method: 'POST', token: operatorToken, body: {} });
      assert.equal(syncBr.status, 200);
      assert.equal(syncBr.data.result.created, 1);
      assert.equal(syncBr.data.result.skippedFallback, 1);
      const br = store.hotels.find((h) => h.hotelCode === 'HN-TEST99')!;
      assert.equal(br.latitude, 21.0285);
      assert.equal(br.longitude, 105.8542);

      // Verify smart GBP auto-matching with A25's real 20-digit numeric storeCode & skipping CLOSED_PERMANENTLY!
      const activeConn = store.googleConnections.find((c) => c.status === 'ACTIVE')!;
      const existingLocs = testAdapter.locationsByConn.get(activeConn.id) ?? [];
      existingLocs.push(
        {
          name: 'accounts/acc-bac/locations/loc-99-kiem-thu',
          accountId: 'acc-bac',
          locationId: 'loc-99-kiem-thu',
          title: 'A25 Premium Hotel - 99 Phố Kiểm Thử',
          storeCode: '12055026274867602199', // 20-digit real A25 GBP storeCode format
          address: '99 Phố Kiểm Thử, Hoàn Kiếm, Hà Nội',
          openStatus: 'OPEN',
          isVerified: true,
        },
        {
          name: 'accounts/acc-bac/locations/loc-closed-180',
          accountId: 'acc-bac',
          locationId: 'loc-closed-180',
          title: 'A25 Hotel - 180 Nguyễn Trãi',
          storeCode: '08701066389937684894',
          address: '180 Nguyễn Trãi, TP.HCM',
          openStatus: 'CLOSED_PERMANENTLY',
          isVerified: true,
        }
      );
      testAdapter.locationsByConn.set(activeConn.id, existingLocs);
      const smartDisc = await apiJson(baseUrl, `/api/google-connections/${activeConn.id}/discover`, {
        method: 'POST',
        token: operatorToken,
      });
      assert.equal(smartDisc.status, 200);
      assert.equal(smartDisc.data.mappedToExistingHotels, 1, 'Must auto-match 20-digit storeCode location to HN-TEST99 by normalized name');
      assert.equal(smartDisc.data.skippedClosedPermanently, 1, 'Must skip CLOSED_PERMANENTLY location');
      assert.ok(
        store.googleLocations.some((g) => g.hotelId === br.id && g.googleLocationId === 'loc-99-kiem-thu'),
        'Google location must link straight into existing A25 Hub branch'
      );

      const pushRes = await apiJson(baseUrl, '/api/hub/push-reviews', { method: 'POST', token: operatorToken, body: {} });
      assert.equal(pushRes.status, 200);
      assert.equal(lastHubAuthHeader, `Bearer ${hubSecret}`);
      assert.equal(lastHubPayload.schemaVersion, '1.2-a25hub-connector');
      assert.equal(pushRes.data.delivery.status, 'PARTIAL');

      const retryRes = await apiJson(baseUrl, `/api/hub/deliveries/${pushRes.data.delivery.id}/retry`, {
        method: 'POST',
        token: operatorToken,
      });
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.data.delivery.status, 'SUCCESS');
      assert.equal(retryRes.data.delivery.retryCount, 1);
    });

    await runTest('7. Cron Scheduler + Clean technical Audit Logs (zero review text / zero secrets)', async () => {
      const sched = await apiJson(baseUrl, '/api/scheduler', {
        method: 'PATCH',
        token: operatorToken,
        body: { enabled: false, intervalMinutes: 45, autoPurgeExpired: true },
      });
      assert.equal(sched.status, 200);
      const runNow = await apiJson(baseUrl, '/api/scheduler/run-now', { method: 'POST', token: operatorToken });
      assert.equal(runNow.status, 200);

      const logsRes = await apiJson(baseUrl, '/api/audit-logs', { token: auditorToken });
      assert.equal(logsRes.status, 200);
      assert.equal(logsRes.data.scope, 'AUDITOR_AND_OPERATOR');
      const serialized = JSON.stringify(logsRes.data.logs);
      assert.equal(serialized.includes(hubSecret), false);
      assert.equal(serialized.includes('Điều hòa không mát'), false);

      // Verify strict 3-tier RBAC visibility on /api/audit-logs:
      // 1) CONNECTOR_OPERATOR sees ONLY self logs
      const opLogsRes = await apiJson(baseUrl, '/api/audit-logs', { token: operatorToken });
      assert.equal(opLogsRes.status, 200);
      assert.equal(opLogsRes.data.scope, 'SELF_ONLY');
      assert.ok(opLogsRes.data.logs.length > 0);
      assert.equal(
        opLogsRes.data.logs.every((l: any) => l.actorUserId === 'user-operator'),
        true,
        'CONNECTOR_OPERATOR must only see their own audit logs'
      );

      // 2) AUDITOR_VIEWER sees auditor + operator logs, NEVER admin logs
      assert.equal(
        logsRes.data.logs.some((l: any) => l.actorUserId === 'user-operator'),
        true,
        'AUDITOR_VIEWER must see CONNECTOR_OPERATOR logs'
      );
      assert.equal(
        logsRes.data.logs.some((l: any) => l.actorUserId === 'user-auditor'),
        true,
        'AUDITOR_VIEWER must see own AUDITOR_VIEWER logs'
      );
      assert.equal(
        logsRes.data.logs.some((l: any) => l.actorUserId === 'user-admin' || String(l.actorRoleSnapshot || '').includes('SYSTEM_ADMIN')),
        false,
        'AUDITOR_VIEWER must NOT see SYSTEM_ADMIN logs'
      );

      // 3) SYSTEM_ADMIN sees ALL logs including admin, auditor, and operator
      const adminLogsRes = await apiJson(baseUrl, '/api/audit-logs', { token: adminToken });
      assert.equal(adminLogsRes.status, 200);
      assert.equal(adminLogsRes.data.scope, 'ALL');
      assert.equal(
        adminLogsRes.data.logs.some((l: any) => l.actorUserId === 'user-admin'),
        true,
        'SYSTEM_ADMIN must see admin logs'
      );
      assert.equal(
        adminLogsRes.data.logs.some((l: any) => l.actorUserId === 'user-operator'),
        true,
        'SYSTEM_ADMIN must see operator logs'
      );
      assert.equal(
        adminLogsRes.data.logs.some((l: any) => l.actorUserId === 'user-auditor'),
        true,
        'SYSTEM_ADMIN must see auditor logs'
      );
      assert.ok(adminLogsRes.data.logs.length >= logsRes.data.logs.length);
      assert.ok(logsRes.data.logs.length >= opLogsRes.data.logs.length);
    });

    await runTest('8. Operational Alerting Webhook (HMAC) + Location Access & Quota 0 QPM Test + Acknowledge', async () => {
      await apiJson(baseUrl, '/api/alerts/config', {
        method: 'PATCH',
        token: adminToken,
        body: {
          enabled: true,
          webhookUrl: `${mockHubBase}/api/alert-hook`,
          webhookSecret: alertSecret,
          notifyOnAuthOrQuota: true,
          notifyOnSyncFailure: true,
          notifyOnHubFailure: true,
        },
      });

      const hotelId = store.googleLocations[0].hotelId!;
      const okCheck = await apiJson(baseUrl, `/api/hotels/${hotelId}/test-access`, { method: 'POST', token: operatorToken });
      assert.equal(okCheck.data.accessOk, true);

      testAdapter.failureCode = 429;
      const quotaCheck = await apiJson(baseUrl, `/api/hotels/${hotelId}/test-access`, { method: 'POST', token: operatorToken });
      testAdapter.failureCode = null;

      assert.equal(quotaCheck.data.accessOk, false);
      assert.equal(quotaCheck.data.quotaStatus, 'QUOTA_ZERO_OR_EXCEEDED');
      assert.ok(alertWebhookHits >= 1);
      assert.equal(lastAlertSignatureValid, true);

      const alertsRes = await apiJson(baseUrl, '/api/alerts', { token: operatorToken });
      const openAlert = alertsRes.data.alerts.find((a: any) => a.status === 'OPEN');
      const ackRes = await apiJson(baseUrl, `/api/alerts/${openAlert.id}/ack`, { method: 'POST', token: operatorToken });
      assert.equal(ackRes.data.alert.status, 'ACKNOWLEDGED');
    });

    await runTest('9. Historical Metrics Snapshot & Programmatic F06 API (Policy Gate enforced)', async () => {
      const blocked = await apiJson(baseUrl, '/api/metrics/summary', { token: auditorToken });
      assert.equal(blocked.status, 403);

      await apiJson(baseUrl, '/api/policy', {
        method: 'PATCH',
        token: adminToken,
        body: { allowHistoricalMetrics: true },
      });
      await apiJson(baseUrl, `/api/hotels/${store.googleLocations[0].hotelId}/sync`, {
        method: 'POST',
        token: operatorToken,
        body: {},
      });

      const f06 = await apiJson(baseUrl, '/api/metrics/summary', { token: auditorToken });
      assert.equal(f06.status, 200);
      assert.ok(f06.data.totalReviews > 0);
      assert.ok(f06.data.snapshots.length >= 1);
    });

    await runTest('10. Branch Mapping CSV Export/Import (with googleAccountRole) & PA3 Hub CSV Export', async () => {
      const exportRes = await fetch(`${baseUrl}/api/hotels/mapping-csv`, {
        headers: { Authorization: `Bearer ${operatorToken}` },
      });
      assert.equal(exportRes.status, 200);
      assert.ok((await exportRes.text()).includes('googleAccountRole'));

      const firstHotel = store.hotels.find((h) => h.id === store.googleLocations[0].hotelId)!;
      const importCsv = [
        'hotelCode,name,region,address,latitude,longitude,hubHotelId,googleAccountRole',
        `"${firstHotel.hotelCode}","${firstHotel.name}","Hà Nội","${firstHotel.address}",21.0333,105.8500,"${firstHotel.hubHotelId || firstHotel.hotelCode}",MANAGER`,
        'DN-NEW01,"A25 Hotel - Đà Nẵng Mới","Cơ sở lẻ","01 Bạch Đằng, Đà Nẵng",16.0678,108.2208,DN-NEW01,OWNER',
      ].join('\n');

      const impRes = await apiJson(baseUrl, '/api/hotels/mapping-csv', {
        method: 'POST',
        token: operatorToken,
        body: { csvText: importCsv },
      });
      assert.equal(impRes.status, 200);
      assert.equal(impRes.data.result.created, 1);
      assert.equal(impRes.data.result.updated, 1);
      assert.equal(store.googleLocations[0].googleAccountRole, 'MANAGER');

      const pa3Res = await fetch(`${baseUrl}/api/hub/export-pa3-csv`, {
        headers: { Authorization: `Bearer ${operatorToken}` },
      });
      assert.equal(pa3Res.status, 200);
      assert.ok((await pa3Res.text()).includes('externalReviewId'));
    });

    await runTest('11. Google Cloud Pub/Sub Real-Time Webhook (401 invalid token + 200 incremental PUBSUB sync)', async () => {
      const psToken = 'pubsub-verify-secret-a25';
      await apiJson(baseUrl, '/api/google-pubsub/config', {
        method: 'PATCH',
        token: adminToken,
        body: { enabled: true, topicName: 'projects/a25/topics/gbp', verificationToken: psToken, autoPushHubOnEvent: false },
      });

      const payload = {
        message: {
          messageId: 'msg-001',
          data: Buffer.from(
            JSON.stringify({ type: 'NEW_REVIEW', locationName: store.googleLocations[0].locationResourceName }),
            'utf8'
          ).toString('base64'),
        },
      };

      const badRes = await fetch(`${baseUrl}/api/google-pubsub/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-PubSub-Token': 'wrong' },
        body: JSON.stringify(payload),
      });
      assert.equal(badRes.status, 401);

      const goodRes = await fetch(`${baseUrl}/api/google-pubsub/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-PubSub-Token': psToken },
        body: JSON.stringify(payload),
      });
      assert.equal(goodRes.status, 200);
      const data: any = await goodRes.json();
      assert.equal(data.syncJob.triggerType, 'PUBSUB');
    });

    await runTest('12. Production safety: removed seed/simulator return 404 + Admin-only branch delete', async () => {
      const seedRes = await apiJson(baseUrl, '/api/hotels/seed-official', { method: 'POST', token: adminToken });
      const simRes = await apiJson(baseUrl, '/api/simulator/inject-review', { method: 'POST', token: adminToken, body: {} });
      assert.equal(seedRes.status, 404);
      assert.equal(simRes.status, 404);

      const targetId = store.hotels[0].id;
      const opDel = await apiJson(baseUrl, `/api/hotels/${targetId}`, { method: 'DELETE', token: operatorToken });
      assert.equal(opDel.status, 403);
      const admDel = await apiJson(baseUrl, `/api/hotels/${targetId}`, { method: 'DELETE', token: adminToken });
      assert.equal(admDel.status, 200);
      assert.equal(store.hotels.some((h) => h.id === targetId), false);

      const opClear = await apiJson(baseUrl, '/api/hotels', { method: 'DELETE', token: operatorToken });
      assert.equal(opClear.status, 403);
      const admClear = await apiJson(baseUrl, '/api/hotels', { method: 'DELETE', token: adminToken });
      assert.equal(admClear.status, 200);
      assert.equal(store.hotels.length, 0);
    });
  } finally {
    scheduler.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockHubServer.close(() => resolve()));
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n=== SUMMARY: ${results.length - failed.length}/${results.length} PASSED ===\n`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
