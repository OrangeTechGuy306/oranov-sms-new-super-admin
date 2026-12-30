'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from '../providers/ThemeContext';
import { usePlatformStore } from '../providers/PlatformStoreContext';
import { usePlatformAuth } from '../providers/PlatformAuthContext';
import { isPlatformDevControlsEnabled } from '@/lib/auth/platformAuthConfig';
import {
  evaluatePlatformRouteAccess,
  hasPlatformPermission,
  hasAnyPlatformPermission,
} from '@/lib/iam/rbac';
import {
  Menu,
  Sun,
  Moon,
  Search,
  ChevronRight,
  ShieldAlert,
  MonitorSmartphone,
  User,
  LogOut,
  Building2,
  Compass,
} from 'lucide-react';
import { getInitials } from '@/lib/utils/formatters';

interface TopBarProps {
  onOpenMobileMenu: () => void;
  mobileMenuOpen?: boolean;
}

const PLATFORM_MODULES = [
  { label: 'Platform Overview', href: '/', category: 'Core' },
  { label: 'Platform Analytics & BI', href: '/analytics', category: 'Executive Analytics' },
  { label: 'School Organizations Directory', href: '/organizations', category: 'Tenant Management' },
  { label: 'Onboard New School', href: '/organizations/new', category: 'Tenant Provisioning' },
  { label: 'Student Information & Admissions Oversight', href: '/student-oversight', category: 'Student Operations' },
  { label: 'Academic & Curriculum Oversight', href: '/academic-oversight', category: 'Academic Operations' },
  { label: 'Examinations & CBT Assessment Governance', href: '/examination-governance', category: 'Academic Operations' },
  { label: 'Subscriptions Hub', href: '/subscriptions', category: 'Billing & Subscriptions' },
  { label: 'Plan Catalogue', href: '/subscriptions/plans', category: 'Billing & Subscriptions' },
  { label: 'Invoices & Ledger', href: '/subscriptions/invoices', category: 'Billing & Subscriptions' },
  { label: 'Payment Monitoring', href: '/subscriptions/payments', category: 'Billing & Subscriptions' },
  { label: 'Renewals & Trials', href: '/subscriptions/renewals', category: 'Billing & Subscriptions' },
  { label: 'Monetization Analytics', href: '/subscriptions/analytics', category: 'Billing & Subscriptions' },
  { label: 'Discount Policies', href: '/subscriptions/discounts', category: 'Billing & Subscriptions' },
  { label: 'Platform Users, Roles & Permissions', href: '/platform-users', category: 'Governance & Security' },
  { label: 'Audit Logs & Compliance', href: '/audit-logs', category: 'Governance & Security' },
  { label: 'Data Governance & Privacy Workflows', href: '/data-governance', category: 'Governance & Security' },
  { label: 'System Health & Operations', href: '/system-health', category: 'Operations & Maintenance' },
  { label: 'Administrative Approvals Queue', href: '/approvals', category: 'Operations & Maintenance' },
  { label: 'Operational Exceptions Queue', href: '/exceptions', category: 'Operations & Maintenance' },
  { label: 'Communications & Delivery Governance', href: '/communications', category: 'Operations & Maintenance' },
  { label: 'Support Desk & Customer Success', href: '/support', category: 'Operations & Maintenance' },
  { label: 'APIs, Webhooks & Integrations', href: '/integrations', category: 'Operations & Maintenance' },
  { label: 'Feature Availability & Entitlements', href: '/features', category: 'Platform Configuration' },
  { label: 'Platform Settings & Feature Flags', href: '/settings', category: 'Platform Configuration' },
  { label: 'Active Sessions & Security', href: '/security/sessions', category: 'Account Security' },
];

export function TopBar({ onOpenMobileMenu, mobileMenuOpen = false }: TopBarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { organizations, subscriptions, plans } = usePlatformStore();
  const { user, primaryRole, permissions, roleDetails, logout, simulateSessionExpiry } = usePlatformAuth();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Global '/' keyboard shortcut & Escape dismissal for popovers
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false);
        if (userMenuOpen) setUserMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [searchOpen, userMenuOpen]);

  useEffect(() => {
    if (searchOpen) {
      const t = setTimeout(() => searchInputRef.current?.focus(), 10);
      return () => clearTimeout(t);
    }
  }, [searchOpen]);

  // Authenticated platform administrator identity (never defaults silently when unauthenticated)
  const currentUser = user;
  const primaryRoleLabel =
    roleDetails[0]?.name || currentUser?.role || 'Platform Administrator';
  const devControlsEnabled =
    process.env.NODE_ENV !== 'production' && isPlatformDevControlsEnabled();

  const handleLogout = async () => {
    setUserMenuOpen(false);
    const result = await logout();
    router.replace(
      result.backendRevoked ? '/login?reason=logout' : '/login?reason=logout_unconfirmed'
    );
  };

  // Build breadcrumbs from pathname with complete module & parameter mappings
  const generateBreadcrumbs = () => {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length === 0) {
      return [{ label: 'Platform Overview', href: '/' }];
    }

    if (pathname === '/security/sessions') {
      return [
        { label: 'Overview', href: '/' },
        { label: 'Active Sessions & Security', href: '/security/sessions' },
      ];
    }

    const breadcrumbs = [{ label: 'Overview', href: '/' }];
    let cumulativeHref = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      cumulativeHref += `/${part}`;

      let label = part;
      if (part === 'organizations') label = 'School Organizations';
      else if (part === 'new') label = 'New';
      else if (part === 'subscriptions') label = 'Subscriptions Hub';
      else if (part === 'subscription') label = 'Subscription & Billing';
      else if (part === 'plans') label = 'Plan Catalogue';
      else if (part === 'invoices') label = 'Invoices & Ledger';
      else if (part === 'payments') label = 'Payment Monitoring';
      else if (part === 'webhooks') label = 'Billing Webhooks';
      else if (part === 'reconciliation') label = 'Payment Reconciliation';
      else if (part === 'refunds') label = 'Refunds Monitoring';
      else if (part === 'adjustments') label = 'Billing Adjustments';
      else if (part === 'credit-notes') label = 'Credit Notes Ledger';
      else if (part === 'dunning') label = 'Dunning Monitoring';
      else if (part === 'renewals') label = 'Renewals & Trials';
      else if (part === 'analytics') label = cumulativeHref === '/analytics' ? 'Platform Analytics & BI' : 'Monetization Analytics';
      else if (part === 'discounts') label = 'Discount Policies';
      else if (part === 'student-oversight') label = 'Student Oversight';
      else if (part === 'academic-oversight') label = 'Academic Oversight';
      else if (part === 'examination-governance') label = 'Examination Governance';
      else if (part === 'integrations') label = 'APIs & Integrations';
      else if (part === 'platform-users') label = 'Platform Users & Roles';
      else if (part === 'audit-logs') label = 'Audit Logs & Compliance';
      else if (part === 'system-health') label = 'System Health & Ops';
      else if (part === 'approvals') label = 'Administrative Approvals';
      else if (part === 'exceptions') label = cumulativeHref === '/subscriptions/exceptions' ? 'Billing Exceptions' : 'Operational Exceptions';
      else if (part === 'communications') label = 'Communications & Delivery';
      else if (part === 'support') label = 'Support Desk & Tenant Success';
      else if (part === 'settings') label = 'Platform Settings';
      else if (part === 'features') label = 'Feature Availability';
      else if (part === 'data-governance') label = 'Data Governance & Privacy';
      else {
        // Dynamic lookups: organization ID, subscription ID, or plan ID
        const matchedOrg = organizations.find((o) => o.id === part);
        const matchedSub = subscriptions.find((s) => s.id === part);
        const matchedPlan = plans.find((p) => p.id === part);
        if (matchedOrg) {
          label = matchedOrg.name;
        } else if (matchedSub) {
          const subOrg = organizations.find((o) => o.id === matchedSub.organizationId);
          label = subOrg ? `${subOrg.name} (${matchedSub.id})` : `Subscription (${matchedSub.id})`;
        } else if (matchedPlan) {
          label = matchedPlan.name;
        } else {
          label = part;
        }
      }

      breadcrumbs.push({ label, href: cumulativeHref });
    }

    return breadcrumbs;
  };

  const breadcrumbs = generateBreadcrumbs();

  const searchResultsOrgs =
    searchQuery.trim() && hasPlatformPermission(permissions, 'organizations.read')
      ? organizations.filter(
          (o) =>
            o.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
            o.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
            o.subdomain.toLowerCase().includes(searchQuery.toLowerCase())
        )
      : [];

  const searchResultsModules = searchQuery.trim()
    ? PLATFORM_MODULES.filter(
        (m) =>
          evaluatePlatformRouteAccess({ user, primaryRole, permissions }, m.href).allowed &&
          (m.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
            m.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
            m.href.toLowerCase().includes(searchQuery.toLowerCase()))
      )
    : [];

  return (
    <header className="h-16 sticky top-0 bg-background/95 backdrop-blur-xs border-b border-border z-20 px-4 flex items-center justify-between gap-4">
      {/* Mobile Menu & Breadcrumbs */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-expanded={mobileMenuOpen}
          aria-controls="platform-mobile-navigation"
          className="md:hidden p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Breadcrumb nav */}
        <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground">
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.href}>
                {idx > 0 && <ChevronRight aria-hidden="true" className="w-3.5 h-3.5 opacity-40 shrink-0" />}
                {isLast ? (
                  <span aria-current="page" className="font-semibold text-foreground truncate max-w-[200px]">
                    {crumb.label}
                  </span>
                ) : (
                  <Link
                    href={crumb.href}
                    className="hover:text-foreground transition-colors truncate max-w-[150px]"
                  >
                    {crumb.label}
                  </Link>
                )}
              </React.Fragment>
            );
          })}
        </nav>
      </div>

      {/* Right side controls: Search, Dev notice, Theme toggle, User menu */}
      <div className="flex items-center gap-2.5">
        {/* Quick search button */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setSearchOpen(!searchOpen)}
            aria-expanded={searchOpen}
            aria-haspopup="dialog"
            aria-label="Open Quick Find search"
            className="flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <Search aria-hidden="true" className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Quick Find...</span>
            <kbd className="hidden lg:inline-block text-[10px] px-1 py-0.2 rounded bg-muted text-muted-foreground font-mono">
              /
            </kbd>
          </button>

          {/* Quick search dropdown */}
          {searchOpen && (
            <>
              <div
                aria-hidden="true"
                className="fixed inset-0 z-30"
                onClick={() => setSearchOpen(false)}
              />
              <div
                role="dialog"
                aria-label="Quick Find"
                className="absolute right-0 top-full mt-2 w-80 bg-card rounded-xl border border-border shadow-xl z-40 p-2 space-y-2 animate-in fade-in zoom-in-95 duration-150"
              >
                <div className="relative">
                  <Search aria-hidden="true" className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    aria-label="Search schools, routes, and platform workspaces"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search schools by name or code..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-muted/50 rounded-lg border border-border focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-border/50 text-xs">
                  {searchResultsModules.length > 0 && (
                    <div className="p-1 space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
                        Platform Workspaces & Governance
                      </div>
                      {searchResultsModules.map((mod) => (
                        <button
                          key={mod.href}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            setSearchQuery('');
                            router.push(mod.href);
                          }}
                          className="w-full text-left p-2 hover:bg-muted rounded-lg cursor-pointer flex items-center justify-between transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground truncate">{mod.label}</p>
                            <p className="text-[10px] text-muted-foreground">{mod.category} • {mod.href}</p>
                          </div>
                          <Compass className="w-3.5 h-3.5 text-primary shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {searchResultsOrgs.length > 0 && (
                    <div className="p-1 space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
                        School Organizations
                      </div>
                      {searchResultsOrgs.map((org) => (
                        <button
                          key={org.id}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            setSearchQuery('');
                            router.push(`/organizations/${org.id}`);
                          }}
                          className="w-full text-left p-2 hover:bg-muted rounded-lg cursor-pointer flex items-center justify-between transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground truncate">{org.name}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {org.code} • {org.subdomain}.schoolsaas.internal
                            </p>
                          </div>
                          <Building2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {searchResultsModules.length === 0 && searchResultsOrgs.length === 0 && searchQuery.trim() && (
                    <div className="p-4 text-center text-muted-foreground text-xs">
                      No workspaces or schools found for &ldquo;{searchQuery}&rdquo;
                    </div>
                  )}

                  {!searchQuery.trim() && (
                    <div className="p-3 text-muted-foreground text-[11px] leading-relaxed">
                      Type to search tenant organizations, governance modules, billing, and settings. Press <kbd className="px-1 py-0.5 rounded bg-muted text-muted-foreground font-mono text-[10px]">ESC</kbd> to exit.
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Development badge */}
        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 text-[11px] font-semibold">
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Frontend Sandbox</span>
        </div>

        {/* Theme toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* Super-admin Profile Menu */}
        {currentUser && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              aria-label={`Account menu for ${currentUser.name}`}
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-muted transition-colors"
            >
              <div className="w-8 h-8 rounded-full bg-primary text-primary-foreground font-bold text-xs flex items-center justify-center shadow-xs">
                {getInitials(currentUser.name)}
              </div>
              <div className="hidden xl:flex flex-col text-left leading-tight">
                <span className="text-xs font-semibold text-foreground">{currentUser.name}</span>
                <span className="text-[10px] text-muted-foreground">{primaryRoleLabel}</span>
              </div>
            </button>

            {/* Profile Dropdown */}
            {userMenuOpen && (
              <>
                <div
                  aria-hidden="true"
                  className="fixed inset-0 z-30"
                  onClick={() => setUserMenuOpen(false)}
                />
                <div
                  role="menu"
                  aria-label="Account actions"
                  className="absolute right-0 top-full mt-2 w-64 bg-card rounded-xl border border-border shadow-xl z-40 p-2 space-y-1 text-xs"
                >
                  <div className="p-3 border-b border-border bg-muted/30 rounded-lg mb-1">
                    <p className="font-semibold text-foreground">{currentUser.name}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{currentUser.email}</p>
                    <span className="inline-block mt-1 text-[10px] font-bold px-1.5 py-0.2 rounded bg-primary/10 text-primary border border-primary/20">
                      {primaryRoleLabel}
                    </span>
                  </div>

                  {hasAnyPlatformPermission(permissions, ['iam.users.read', 'iam.roles.read', 'iam.permissions.view']) && (
                    <Link
                      href="/platform-users"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 p-2 rounded-lg hover:bg-muted text-foreground transition-colors"
                    >
                      <User className="w-4 h-4 text-muted-foreground" />
                      Manage Platform Users
                    </Link>
                  )}

                  {hasAnyPlatformPermission(permissions, ['platform.settings.read', 'platform.settings.update']) && (
                    <Link
                      href="/settings"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 p-2 rounded-lg hover:bg-muted text-foreground transition-colors"
                    >
                      <ShieldAlert className="w-4 h-4 text-muted-foreground" />
                      Security & Settings
                    </Link>
                  )}

                  <Link
                    href="/security/sessions"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 p-2 rounded-lg hover:bg-muted text-foreground transition-colors"
                  >
                    <MonitorSmartphone className="w-4 h-4 text-muted-foreground" />
                    Active Sessions
                  </Link>

                  {process.env.NODE_ENV !== 'production' && devControlsEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        simulateSessionExpiry();
                      }}
                      className="w-full flex items-center gap-2 p-2 rounded-lg text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors text-left"
                    >
                      <ShieldAlert className="w-4 h-4" />
                      Simulate Session Expiry (Dev)
                    </button>
                  )}

                  <div className="pt-1 border-t border-border mt-1">
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2 p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      Sign Out
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
