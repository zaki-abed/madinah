import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { AppShell } from './layout/AppShell';
import { navItems } from './layout/nav';
import { ACCOUNT_PAGES, AccountPages } from './pages/account-pages/AccountPages';
import { Accounts } from './pages/accounts/Accounts';
import { AddAccount } from './pages/add-account/AddAccount';
import { Customer } from './pages/customer/Customer';
import { Dashboard } from './pages/dashboard/Dashboard';
import { Cards } from './pages/cards/Cards';
import { Clients } from './pages/customers/Clients';
import { Debts } from './pages/debts/Debts';
import { Expenses } from './pages/expenses/Expenses';
import { EgpFund, UsdtFund } from './pages/funds/Fund';
import { Vault } from './pages/accounts/Vault';
import { Internal } from './pages/internal/Internal';
import { Limits } from './pages/limits/Limits';
import { Login } from './pages/Login';
import { Offices } from './pages/offices/Offices';
import { Portal } from './pages/portal/Portal';
import { Providers } from './pages/providers/Providers';
import { Team } from './pages/team/Team';
import { Transfer } from './pages/transfer/Transfer';
import { TransfersList } from './pages/transfers-list/TransfersList';
import { Placeholder } from './pages/Placeholder';

/** يحمي الشاشات: بدون جلسة يحوّل إلى صفحة الدخول ويتذكر الصفحة المطلوبة. */
function Protected() {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) return null; // جارٍ التحقق من الجلسة
  if (user === null) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <AppShell />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      {/* صفحة المكتب الخارجية: للعرض فقط، بلا تسجيل دخول */}
      <Route path="/o/:token" element={<Portal />} />
      <Route element={<Protected />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/accounts/new" element={<AddAccount />} />
        {Object.entries(ACCOUNT_PAGES).map(([path, config]) => (
          <Route key={path} path={path} element={<AccountPages key={path} config={config} />} />
        ))}
        <Route path="/providers" element={<Providers />} />
        <Route path="/team" element={<Team />} />
        <Route path="/vaults/:key" element={<Vault />} />
        <Route path="/internal-transfer" element={<Internal />} />
        <Route path="/transfers" element={<TransfersList />} />
        <Route path="/transfers/new" element={<Transfer />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/clients/:id" element={<Customer />} />
        <Route path="/debts" element={<Debts />} />
        <Route path="/offices" element={<Offices />} />
        <Route path="/limits" element={<Limits />} />
        <Route path="/cards" element={<Cards />} />
        <Route path="/expenses" element={<Expenses />} />
        <Route path="/usdt-fund" element={<UsdtFund />} />
        <Route path="/egp-fund" element={<EgpFund />} />
        {navItems.map((item) =>
          item.kind === 'link' && !['/', '/accounts', '/team', '/transfers', '/clients', '/debts', '/offices', '/limits', '/cards', '/expenses', '/usdt-fund', '/egp-fund', ...Object.keys(ACCOUNT_PAGES)].includes(item.to) ? (
            <Route key={item.to} path={item.to} element={<Placeholder title={item.label} />} />
          ) : null,
        )}
        {/* PayPal والبطاقات في بند «قريباً» من القائمة حتى المرحلة الخامسة. الروابط إليهما من صفحات الحسابات تبقى تعمل. */}
        <Route path="/paypal" element={<Placeholder title="PayPal" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
