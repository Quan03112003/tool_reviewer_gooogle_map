import { RoleCode, User } from '../types.js';
import type { PrototypeStore } from '../services/store.js';

export function hasAnyRole(user: User, roles: RoleCode[]): boolean {
  return user.roles.some((r) => roles.includes(r));
}

export function logUnauthorizedAccess(
  store: PrototypeStore,
  user: User,
  action: string,
  entityType: string,
  entityId: string,
  detail: string
) {
  store.appendAuditLog({
    actorUserId: user.id,
    actorRoleSnapshot: user.roles.join(','),
    action: `UNAUTHORIZED_${action}`,
    entityType,
    entityId,
    beforeData: null,
    afterData: null,
    status: 'FAILURE',
    errorDetail: detail,
    ipAddress: '127.0.0.1',
  });
}
