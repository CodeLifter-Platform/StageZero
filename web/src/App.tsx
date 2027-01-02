import { Route, Routes } from 'react-router-dom';
import { AnonymousOnly, RequireOperator } from './app/guards';
import { DomainsProvider } from './app/domains';
import { NeedsDomains } from './app/NeedsDomains';
import { SessionProvider } from './app/session';
import { ToastProvider } from './app/toast';
import { CrashBoundary } from './feedback/CrashScreen';
import { HelpFeedbackProvider } from './feedback/HelpFeedbackProvider';
import { AccountSetupPage } from './pages/auth/AccountSetupPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { LoginPage } from './pages/auth/LoginPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { SetupPage } from './pages/auth/SetupPage';
import { DnsConfigPage } from './pages/dns/DnsConfigPage';
import { DomainsPage } from './pages/domains/DomainsPage';
import { HomePage } from './pages/HomePage';
import { IpMonitorPage } from './pages/IpMonitorPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { AccessStatusPage } from './pages/tunnel/AccessStatusPage';
import { TunnelRouteEditPage } from './pages/tunnel/TunnelRouteEditPage';
import { TunnelRoutesPage } from './pages/tunnel/TunnelRoutesPage';
import { StoragePage } from './pages/storage/StoragePage';
import { TunnelSettingsPage } from './pages/tunnel/TunnelSettingsPage';

export function App() {
  return (
    <CrashBoundary>
      <ToastProvider>
        <SessionProvider>
          <AppRoutes />
        </SessionProvider>
      </ToastProvider>
    </CrashBoundary>
  );
}

export function AppRoutes() {
  return (
    <HelpFeedbackProvider>
      <DomainsProvider>
        <Routes>
          <Route path="/login" element={<AnonymousOnly><LoginPage /></AnonymousOnly>} />
          <Route path="/setup" element={<AnonymousOnly allowFreshInstall><SetupPage /></AnonymousOnly>} />
          <Route path="/forgot-password" element={<AnonymousOnly><ForgotPasswordPage /></AnonymousOnly>} />
          <Route path="/reset-password" element={<AnonymousOnly><ResetPasswordPage /></AnonymousOnly>} />
          <Route path="/account-setup" element={<AccountSetupPage />} />

          <Route path="/" element={<RequireOperator><HomePage /></RequireOperator>} />
          <Route path="/ip-monitor" element={<RequireOperator><IpMonitorPage /></RequireOperator>} />
          <Route path="/domains" element={<RequireOperator><DomainsPage /></RequireOperator>} />
          <Route path="/dns-config" element={<RequireOperator><NeedsDomains><DnsConfigPage /></NeedsDomains></RequireOperator>} />
          <Route path="/tunnel-routes" element={<RequireOperator><NeedsDomains><TunnelRoutesPage /></NeedsDomains></RequireOperator>} />
          <Route path="/tunnel-routes/add" element={<RequireOperator><TunnelRouteEditPage /></RequireOperator>} />
          <Route path="/tunnel-routes/edit/:id" element={<RequireOperator><TunnelRouteEditPage /></RequireOperator>} />
          <Route path="/tunnel-routes/access/:id" element={<RequireOperator><AccessStatusPage /></RequireOperator>} />
          <Route path="/tunnel-settings" element={<RequireOperator><NeedsDomains><TunnelSettingsPage /></NeedsDomains></RequireOperator>} />
          <Route path="/storage" element={<RequireOperator><StoragePage /></RequireOperator>} />
          <Route path="/settings" element={<RequireOperator><SettingsPage /></RequireOperator>} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </DomainsProvider>
    </HelpFeedbackProvider>
  );
}
