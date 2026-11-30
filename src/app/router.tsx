import { createBrowserRouter, Navigate } from 'react-router-dom'
import { Providers } from './Providers'
import { halaman } from './halaman'
import { AppLayout } from '@/components/layout/AppLayout'
import { LoginPage } from '@/features/auth/LoginPage'
import { JUDUL_INTEGRASI } from '@/lib/fitur'
import { NotFoundPage } from '@/features/misc/NotFoundPage'
import { RouteErrorPage } from '@/features/misc/RouteErrorPage'
import { RequirePermission } from '@/features/auth/RequirePermission'

// Halaman di bawah dimuat saat dibuka. Kerangka aplikasi, halaman login, dan
// halaman galat tetap ikut unduhan awal supaya selalu bisa tampil.
const ForgotPasswordPage = halaman(() => import('@/features/auth/ForgotPasswordPage'), 'ForgotPasswordPage')
const ResetPasswordPage = halaman(() => import('@/features/auth/ResetPasswordPage'), 'ResetPasswordPage')
const DashboardPage = halaman(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage')
const InvoiceListPage = halaman(() => import('@/features/invoices/InvoiceListPage'), 'InvoiceListPage')
const InvoiceNewPage = halaman(() => import('@/features/invoices/InvoiceNewPage'), 'InvoiceNewPage')
const RenewalDuePage = halaman(() => import('@/features/invoices/RenewalDuePage'), 'RenewalDuePage')
const InvoiceDetailPage = halaman(() => import('@/features/invoices/InvoiceDetailPage'), 'InvoiceDetailPage')
const MemberListPage = halaman(() => import('@/features/members/MemberListPage'), 'MemberListPage')
const MemberDetailPage = halaman(() => import('@/features/members/MemberDetailPage'), 'MemberDetailPage')
const MembershipLengthPage = halaman(() => import('@/features/members/MembershipLengthPage'), 'MembershipLengthPage')
const ChapterListPage = halaman(() => import('@/features/chapters/ChapterListPage'), 'ChapterListPage')
const PaymentDetailPage = halaman(() => import('@/features/payments/PaymentDetailPage'), 'PaymentDetailPage')
const PaymentProofsPage = halaman(() => import('@/features/payments/PaymentProofsPage'), 'PaymentProofsPage')
const PaymentListPage = halaman(() => import('@/features/payments/PaymentListPage'), 'PaymentListPage')
const SettingsPage = halaman(() => import('@/features/settings/SettingsPage'), 'SettingsPage')
const IntegrasiPage = halaman(() => import('@/features/settings/IntegrasiPage'), 'IntegrasiPage')
const ImportPage = halaman(() => import('@/features/import/ImportPage'), 'ImportPage')
const RenewalPage = halaman(() => import('@/features/renewal/RenewalPage'), 'RenewalPage')
const RenewalSubmissionPage = halaman(() => import('@/features/renewal/RenewalSubmissionPage'), 'RenewalSubmissionPage')
const RenewalReportPage = halaman(() => import('@/features/renewal/RenewalReportPage'), 'RenewalReportPage')
const BusinessFieldsPage = halaman(() => import('@/features/settings/BusinessFieldsPage'), 'BusinessFieldsPage')
const UsersPage = halaman(() => import('@/features/users/UsersPage'), 'UsersPage')
const BlackboxPage = halaman(() => import('@/features/blackbox/BlackboxPage'), 'BlackboxPage')
const ApiConsolePage = halaman(() => import('@/features/apiconsole/ApiConsolePage'), 'ApiConsolePage')
const UrgentPage = halaman(() => import('@/features/urgent/UrgentPage'), 'UrgentPage')
const NotificationsPage = halaman(() => import('@/features/notifications/NotificationsPage'), 'NotificationsPage')
const ProfilePage = halaman(() => import('@/features/profile/ProfilePage'), 'ProfilePage')
const ReportPage = halaman(() => import('@/features/reports/ReportPage'), 'ReportPage')
const PanduanPage = halaman(() => import('@/features/panduan/PanduanPage'), 'PanduanPage')

export const router = createBrowserRouter([
  {
    element: <Providers />,
    // Catches render/loader errors anywhere below instead of showing React
    // Router's raw "Unexpected Application Error!" stack trace.
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      {
        element: <AppLayout />,
        children: [
          { path: '/', element: <Navigate to="/dashboard" replace /> },
          { path: '/dashboard', element: <DashboardPage /> },
          { path: '/urgent', element: <UrgentPage /> },
          { path: '/notifications', element: <NotificationsPage /> },
          { path: '/profile', element: <ProfilePage /> },

          // Invoices — order matters: static segments before the :id param.
          { path: '/invoices', element: <InvoiceListPage /> },
          {
            path: '/invoices/new',
            element: (
              <RequirePermission permission="invoice:create">
                <InvoiceNewPage />
              </RequirePermission>
            ),
          },
          { path: '/invoices/renewal-due', element: <RenewalDuePage /> },
          { path: '/invoices/:id', element: <InvoiceDetailPage /> },

          { path: '/members', element: <MemberListPage /> },
          { path: '/members/lama-keanggotaan', element: <MembershipLengthPage /> },
          { path: '/members/:id', element: <MemberDetailPage /> },

          { path: '/chapters', element: <ChapterListPage /> },
          { path: '/payments', element: <PaymentListPage /> },
          { path: '/payments/proofs', element: <PaymentProofsPage /> },
          { path: '/payments/:id', element: <PaymentDetailPage /> },
          { path: '/reports', element: <ReportPage /> },
          { path: '/panduan', element: <PanduanPage /> },

          {
            path: '/settings',
            element: (
              <RequirePermission permission="settings:manage">
                <SettingsPage />
              </RequirePermission>
            ),
          },
          {
            // Tanpa permission khusus: MC harus bisa membukanya untuk menjawab,
            // dan MC memang tidak punya izin menulis apa pun yang lain. Siapa
            // yang boleh MENJAWAB diperiksa di server, bukan di rute.
            path: '/renewal',
            element: <RenewalPage />,
          },
          // Semua peran: kolomnya mengikuti peran, dan server membatasi chapternya.
          { path: '/renewal/report', element: <RenewalReportPage /> },
          {
            // Admin saja: menandai pengajuan ke BNI Global adalah pekerjaan
            // finance nasional, dan server menolaknya dari peran lain.
            path: '/renewal/submissions',
            element: (
              <RequirePermission permission="invoice:manage">
                <RenewalSubmissionPage />
              </RequirePermission>
            ),
          },
          {
            path: '/settings/business-fields',
            element: (
              <RequirePermission permission="settings:manage">
                <BusinessFieldsPage />
              </RequirePermission>
            ),
          },
          {
            // Admin saja. Impor menulis lintas chapter sekaligus — mengizinkan
            // ST berarti memberi jalan mengubah data chapter lain lewat satu
            // berkas, melewati seluruh batas chapter yang dijaga di server.
            path: '/settings/import',
            element: (
              <RequirePermission permission="settings:manage">
                <ImportPage />
              </RequirePermission>
            ),
          },
          {
            // Pengelolaan akun butuh settings:manage — hanya admin. Peran ST
            // dan MC yang dibuat di sini adalah batas keamanan sistem, jadi
            // yang boleh membuatnya harus lebih sempit daripada yang memakainya.
            path: '/settings/users',
            element: (
              <RequirePermission permission="settings:manage">
                <UsersPage />
              </RequirePermission>
            ),
          },

          {
            path: '/integrasi',
            // Tanpa kartu yang tersisa, alamat lama diarahkan ke dashboard
            // supaya penanda halaman orang tidak mendarat di layar kosong.
            element: JUDUL_INTEGRASI ? (
              <RequirePermission permission="settings:manage">
                <IntegrasiPage />
              </RequirePermission>
            ) : (
              <Navigate to="/dashboard" replace />
            ),
          },
          {
            path: '/blackbox',
            element: (
              <RequirePermission permission="settings:manage">
                <BlackboxPage />
              </RequirePermission>
            ),
          },
          {
            path: '/api-console',
            element: (
              <RequirePermission permission="settings:manage">
                <ApiConsolePage />
              </RequirePermission>
            ),
          },

          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
])
