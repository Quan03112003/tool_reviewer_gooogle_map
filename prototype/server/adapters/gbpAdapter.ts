import {
  GbpAccount,
  GbpBatchGetReviewsResponse,
  GbpListReviewsResponse,
  GbpLocation,
  GbpReview,
} from '../types.js';

export class GbpApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'GbpApiError';
  }
}

/**
 * Google Business Profile API Adapter contract (BA Phase 1 — Read-only collection, NO updateReply):
 * - Supports Multi-Account OAuth 2.0 via connectionId
 * - Supports accounts.list, locations.list, accounts.locations.reviews.list, and batchGetReviews (max 50 locations/call)
 */
export interface GbpAdapter {
  listAccounts(connectionId: string): Promise<GbpAccount[]>;
  listLocations(connectionId: string, accountId: string): Promise<GbpLocation[]>;
  listReviews(params: {
    connectionId: string;
    locationResourceName: string;
    pageSize?: number;
    pageToken?: string;
    orderBy?: 'updateTime desc' | 'rating' | 'rating desc';
  }): Promise<GbpListReviewsResponse>;
  batchGetReviews(params: {
    connectionId: string;
    accountId: string;
    locationNames: string[]; // Max 50 verified locations per Google API limit
    pageSize?: number;
    pageToken?: string;
    orderBy?: string;
    ignoreRatingOnlyReviews?: boolean;
  }): Promise<GbpBatchGetReviewsResponse>;
}

/**
 * Production Google Business Profile API Adapter (OAuth 2.0 Multi-Account ONLY).
 * - Uses 1 shared A25 Google Cloud Project with per-connection OAuth access/refresh tokens.
 * - Never uses API keys (Google Places API) and never performs scraping.
 */
export class RealGbpAdapter implements GbpAdapter {
  constructor(private readonly getAccessToken: (connectionId: string) => Promise<string>) {}

  private async gbpFetch<T>(
    connectionId: string,
    url: string,
    init?: RequestInit
  ): Promise<{ data: T; httpStatus: number }> {
    const token = await this.getAccessToken(connectionId);
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      body = { rawText: text };
    }

    if (!res.ok) {
      const errObj = body.error as { status?: string; message?: string } | undefined;
      const errMsg = errObj?.message || `HTTP ${res.status}: ${text.slice(0, 220)}`;
      const errCode =
        errObj?.status ||
        (res.status === 401
          ? 'UNAUTHENTICATED'
          : res.status === 403
            ? 'PERMISSION_DENIED'
            : res.status === 429
              ? 'RESOURCE_EXHAUSTED'
              : 'GOOGLE_API_ERROR');
      throw new GbpApiError(res.status, errCode, errMsg);
    }

    return { data: body as T, httpStatus: res.status };
  }

  async listAccounts(connectionId: string): Promise<GbpAccount[]> {
    const { data } = await this.gbpFetch<{
      accounts?: Array<{ name: string; accountName?: string; type?: string }>;
    }>(connectionId, 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts');

    return (data.accounts ?? []).map((a) => ({
      name: a.name,
      accountId: a.name.replace(/^accounts\//, ''),
      accountName: a.accountName || a.name,
      type: (a.type as GbpAccount['type']) || 'LOCATION_GROUP',
    }));
  }

  async listLocations(connectionId: string, accountId: string): Promise<GbpLocation[]> {
    const results: GbpLocation[] = [];
    let pageToken: string | undefined;
    const readMask = 'name,title,storeCode,storefrontAddress,metadata,latlng,openInfo';

    do {
      const url = new URL(`https://mybusinessbusinessinformation.googleapis.com/v1/accounts/${accountId}/locations`);
      url.searchParams.set('readMask', readMask);
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const { data } = await this.gbpFetch<{
        locations?: Array<{
          name: string;
          title?: string;
          storeCode?: string;
          storefrontAddress?: { addressLines?: string[]; locality?: string; administrativeArea?: string };
          metadata?: { placeId?: string; mapsUri?: string; hasGoogleUpdated?: boolean };
          latlng?: { latitude?: number; longitude?: number };
          openInfo?: { status?: string };
        }>;
        nextPageToken?: string;
      }>(connectionId, url.toString());

      for (const loc of data.locations ?? []) {
        const locationId = loc.name.replace(/^locations\//, '').replace(/^accounts\/[^/]+\/locations\//, '');
        const fullName = `accounts/${accountId}/locations/${locationId}`;
        const addrParts = [
          ...(loc.storefrontAddress?.addressLines ?? []),
          loc.storefrontAddress?.locality,
          loc.storefrontAddress?.administrativeArea,
        ].filter(Boolean);

        results.push({
          name: fullName,
          accountId,
          locationId,
          title: loc.title || locationId,
          storeCode: loc.storeCode,
          placeId: loc.metadata?.placeId,
          mapsUri: loc.metadata?.mapsUri,
          address: addrParts.join(', ') || 'Chưa có địa chỉ trên Google',
          latitude: loc.latlng?.latitude ?? null,
          longitude: loc.latlng?.longitude ?? null,
          openStatus: loc.openInfo?.status || 'OPEN',
          isVerified: true,
        });
      }

      pageToken = data.nextPageToken;
    } while (pageToken);

    return results;
  }

  async listReviews(params: {
    connectionId: string;
    locationResourceName: string;
    pageSize?: number;
    pageToken?: string;
    orderBy?: 'updateTime desc' | 'rating' | 'rating desc';
  }): Promise<GbpListReviewsResponse> {
    const pageSize = Math.min(Math.max(params.pageSize ?? 50, 1), 50);
    const url = new URL(`https://mybusiness.googleapis.com/v4/${params.locationResourceName}/reviews`);
    url.searchParams.set('pageSize', String(pageSize));
    if (params.pageToken) url.searchParams.set('pageToken', params.pageToken);
    if (params.orderBy) url.searchParams.set('orderBy', params.orderBy);

    const { data, httpStatus } = await this.gbpFetch<{
      reviews?: GbpReview[];
      averageRating?: number;
      totalReviewCount?: number;
      nextPageToken?: string;
    }>(params.connectionId, url.toString());

    return {
      reviews: data.reviews ?? [],
      averageRating: data.averageRating ?? 0,
      totalReviewCount: data.totalReviewCount ?? (data.reviews?.length ?? 0),
      nextPageToken: data.nextPageToken,
      rawPayload: data as Record<string, unknown>,
      httpStatus,
    };
  }

  async batchGetReviews(params: {
    connectionId: string;
    accountId: string;
    locationNames: string[];
    pageSize?: number;
    pageToken?: string;
    orderBy?: string;
    ignoreRatingOnlyReviews?: boolean;
  }): Promise<GbpBatchGetReviewsResponse> {
    if (params.locationNames.length > 50) {
      throw new GbpApiError(
        400,
        'INVALID_ARGUMENT',
        'Google Business Profile batchGetReviews giới hạn tối đa 50 địa điểm mỗi lần gọi.'
      );
    }

    const url = `https://mybusiness.googleapis.com/v4/accounts/${params.accountId}/locations:batchGetReviews`;
    const body: Record<string, unknown> = {
      locationNames: params.locationNames,
      pageSize: Math.min(Math.max(params.pageSize ?? 50, 1), 50),
      orderBy: params.orderBy ?? 'updateTime desc',
      ignoreRatingOnlyReviews: Boolean(params.ignoreRatingOnlyReviews),
    };
    if (params.pageToken) body.pageToken = params.pageToken;

    const { data, httpStatus } = await this.gbpFetch<{
      locationReviews?: Array<{ name?: string; review?: GbpReview }>;
      nextPageToken?: string;
    }>(params.connectionId, url, {
      method: 'POST',
      body: JSON.stringify(body),
    });

    const locationReviews = (data.locationReviews ?? [])
      .filter((item): item is { name?: string; review: GbpReview } => Boolean(item.review))
      .map((item) => ({
        locationName:
          item.name ||
          item.review.name.split('/reviews/')[0] ||
          params.locationNames[0],
        review: item.review,
      }));

    return {
      locationReviews,
      nextPageToken: data.nextPageToken,
      rawPayload: data as Record<string, unknown>,
      httpStatus,
    };
  }
}
