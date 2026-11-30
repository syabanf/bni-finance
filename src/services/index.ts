/**
 * Service container — the composition root.
 *
 * The UI imports repositories from HERE, never from a concrete module.
 * `dataSource` picks between the in-memory mock and the HTTP implementations
 * that talk to the Go backend — no page or hook changes either way. The choice
 * is a runtime setting (a button in Pengaturan), not a build-time env var, so a
 * demo can switch without restarting the dev server.
 */

import type {
  AuthRepository,
  ChapterRepository,
  DashboardRepository,
  ReportRepository,
  InvoiceRepository,
  MemberRepository,
  PaymentRepository,
  SettingsRepository,
  ImportRepository,
  RenewalRepository,
  PeriodRepository,
  ProofRepository,
  BusinessFieldRepository,
  UserRepository,
} from './types'

import { isMockMode } from './dataSource'
import { cacheSingkat, lalu } from './cache'

import { mockAuthRepository } from './mock/authRepository'
import { mockChapterRepository } from './mock/chapterRepository'
import { mockDashboardRepository } from './mock/dashboardRepository'
import { mockInvoiceRepository } from './mock/invoiceRepository'
import { mockMemberRepository } from './mock/memberRepository'
import { mockPaymentRepository } from './mock/paymentRepository'
import { mockSettingsRepository } from './mock/settingsRepository'
import { mockImportRepository } from './mock/importRepository'
import { mockRenewalRepository } from './mock/renewalRepository'
import { mockPeriodRepository } from './mock/periodRepository'
import { mockProofRepository } from './mock/proofRepository'
import { mockBusinessFieldRepository } from './mock/businessFieldRepository'
import { mockReportRepository } from './mock/reportRepository'
import { mockUserRepository } from './mock/userRepository'

import { apiAuthRepository } from './api/authRepository'
import { apiChapterRepository } from './api/chapterRepository'
import { apiDashboardRepository } from './api/dashboardRepository'
import { apiInvoiceRepository } from './api/invoiceRepository'
import { apiMemberRepository } from './api/memberRepository'
import { apiPaymentRepository } from './api/paymentRepository'
import { apiSettingsRepository } from './api/settingsRepository'
import { apiImportRepository } from './api/importRepository'
import { apiRenewalRepository } from './api/renewalRepository'
import { apiPeriodRepository } from './api/periodRepository'
import { apiProofRepository } from './api/proofRepository'
import { apiBusinessFieldRepository } from './api/businessFieldRepository'
import { apiReportRepository } from './api/reportRepository'
import { apiUserRepository } from './api/userRepository'

const useMock = isMockMode()

interface Services {
  auth: AuthRepository
  chapters: ChapterRepository
  members: MemberRepository
  invoices: InvoiceRepository
  settings: SettingsRepository
  payments: PaymentRepository
  dashboard: DashboardRepository
  reports: ReportRepository
  users: UserRepository
  renewals: RenewalRepository
  periods: PeriodRepository
  proofs: ProofRepository
  businessFields: BusinessFieldRepository
  imports: ImportRepository
}

const mockServices: Services = {
  auth: mockAuthRepository,
  chapters: mockChapterRepository,
  members: mockMemberRepository,
  invoices: mockInvoiceRepository,
  settings: mockSettingsRepository,
  payments: mockPaymentRepository,
  dashboard: mockDashboardRepository,
  reports: mockReportRepository,
  users: mockUserRepository,
  renewals: mockRenewalRepository,
  periods: mockPeriodRepository,
  proofs: mockProofRepository,
  businessFields: mockBusinessFieldRepository,
  imports: mockImportRepository,
}

const apiServices: Services = {
  auth: apiAuthRepository,
  chapters: apiChapterRepository,
  members: apiMemberRepository,
  invoices: apiInvoiceRepository,
  settings: apiSettingsRepository,
  payments: apiPaymentRepository,
  dashboard: apiDashboardRepository,
  reports: apiReportRepository,
  users: apiUserRepository,
  renewals: apiRenewalRepository,
  periods: apiPeriodRepository,
  proofs: apiProofRepository,
  businessFields: apiBusinessFieldRepository,
  imports: apiImportRepository,
}

const dasar: Services = useMock ? mockServices : apiServices

// Data referensi di-cache semenit dan dibuang setiap kali datanya diubah lewat
// aplikasi ini, termasuk impor yang bisa membuat chapter baru.
const daftarChapter = cacheSingkat(() => dasar.chapters.list(), 60_000)
const biaya = cacheSingkat(() => dasar.settings.getFees(), 60_000)

export const services: Services = {
  ...dasar,
  chapters: {
    ...dasar.chapters,
    list: daftarChapter.get,
    create: lalu(dasar.chapters.create, daftarChapter),
    update: lalu(dasar.chapters.update, daftarChapter),
    remove: lalu(dasar.chapters.remove, daftarChapter),
    sync: lalu(dasar.chapters.sync, daftarChapter),
  },
  members: { ...dasar.members, sync: lalu(dasar.members.sync, daftarChapter) },
  settings: { ...dasar.settings, getFees: biaya.get, updateFees: lalu(dasar.settings.updateFees, biaya) },
  imports: { ...dasar.imports, apply: lalu(dasar.imports.apply, daftarChapter) },
}

// Convenience named exports
export const {
  auth: authService,
  chapters: chapterService,
  members: memberService,
  invoices: invoiceService,
  settings: settingsService,
  payments: paymentService,
  dashboard: dashboardService,
  reports: reportService,
  users: userService,
  renewals: renewalService,
  periods: periodService,
  proofs: proofService,
  businessFields: businessFieldService,
  imports: importService,
} = services
