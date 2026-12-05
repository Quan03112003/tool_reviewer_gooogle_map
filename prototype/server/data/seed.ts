import { User } from '../types.js';

/**
 * Bootstrap PCNTT accounts created ONLY when initializing a brand-new empty PostgreSQL database.
 * Zero mock hotels, zero mock Google connections/locations, and zero mock reviews exist in production code.
 */
export const SEED_USERS: User[] = [
  {
    id: 'user-admin',
    employeeCode: 'A25-IT-001',
    email: 'admin.it@a25hotels.vn',
    fullName: 'Quản trị hệ thống (PCNTT)',
    department: 'PCNTT',
    authProvider: 'LOCAL',
    isActive: true,
    roles: ['SYSTEM_ADMIN'],
    lastLoginAt: null,
    createdAt: '2026-09-01T00:00:00Z',
  },
  {
    id: 'user-operator',
    employeeCode: 'A25-IT-002',
    email: 'operator.pcntt@a25hotels.vn',
    fullName: 'Vận hành Connector (PCNTT)',
    department: 'PCNTT',
    authProvider: 'LOCAL',
    isActive: true,
    roles: ['CONNECTOR_OPERATOR'],
    lastLoginAt: null,
    createdAt: '2026-09-01T00:00:00Z',
  },
  {
    id: 'user-auditor',
    employeeCode: 'A25-AUD-003',
    email: 'auditor.a25@a25hotels.vn',
    fullName: 'Giám sát & Kiểm toán (Chỉ đọc)',
    department: 'Kiểm toán nội bộ',
    authProvider: 'LOCAL',
    isActive: true,
    roles: ['AUDITOR_VIEWER'],
    lastLoginAt: null,
    createdAt: '2026-09-01T00:00:00Z',
  },
];
