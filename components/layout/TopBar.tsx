'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from '../providers/ThemeContext';
import { usePlatformStore } from '../providers/platformStoreCore';
import { usePlatformAuth } from '../providers/PlatformAuthContext';
import { getPlatformDataSourceMode, PlatformApiError } from '@/lib/api/dataSource';
import { getPlatformFrontendEnvConfig } from '@/lib/config/env';
import { platformService } from '@/lib/api/platformService';
import type { PlatformOrganizationSummaryDto } from '@/lib/api/contracts';
import {
  PLATFORM_QUICK_FIND_MODULES,
  buildPlatformBreadcrumbs,
  resolveChromeEnvironmentBadge,
} from '@/lib/chrome/platformChromeHelpers';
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

export function TopBar({ onOpenMobileMenu, mobileMenuOpen = false }: TopBarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const isApiMode = getPlatformDataSourceMode() === 'api';
  const envConfig = getPlatformFrontendEnvConfig();
  const envBadge = resolveChromeEnvironmentBadge(isApiMode, envConfig.appEnv);
  const { organizations, subscriptions, plans } = usePlatformStore();
  const { authState, user, primaryRole, permissions, roleDetails, logout, simulateSessionExpiry } = usePlatformAuth();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [liveOrgResults, setLiveOrgResults] = useState<PlatformOrganizationSummaryDto[]>([]);
  const [liveSearchTerm, setLiveSearchTerm] = useState('');
  const [liveSearchStatus, setLiveSearchStatus] = useState<'idle' | 'loading' | 'success' | 'forbidden' | 'error'>('idle');
  const [liveSearchError, setLiveSearchError] = useState<string | null>(null);
  const liveSearchEpochRef = useRef(0);
  const liveSearchAbortRef = useRef<AbortController | null>(null);

  const canSearchOrgs = hasPlatformPermission(permissions, 'organizations.read');
  const trimmedSearch = searchQuery.trim();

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

  // Live debounced Quick Find organization search against GET /api/platform/v1/organizations
  // (matches name, code, slug only — Zero-PII, authorized via organizations.read).
  useEffect(() => {
    liveSearchAbortRef.current?.abort();
    liveSearchAbortRef.current = null;

    if (!isApiMode || !searchOpen || authState !== 'AUTHENTICATED' || trimmedSearch.length < 2 || !canSearchOrgs) {
      liveSearchEpochRef.current += 1;
      return;
    }

    const epoch = ++liveSearchEpochRef.current;
    const controller = new AbortController();
    liveSearchAbortRef.current = controller;

    const timer = setTimeout(() => {
      setLiveSearchStatus('loading');
      setLiveSearchError(null);
      platformService
        .listOrganizationsPaginated(
          { search: trimmedSearch, page: 1, limit: 8 },
          { signal: controller.signal, suppressForbiddenHandler: true }
        )
        .then(
          (res) => {
            if (epoch !== liveSearchEpochRef.current || controller.signal.aborted) return;
            setLiveOrgResults(res.data);
            setLiveSearchTerm(trimmedSearch);
            setLiveSearchStatus('success');
          },
          (err) => {
            if (epoch !== liveSearchEpochRef.current || controller.signal.aborted) return;
            if (err instanceof PlatformApiError && err.isCancelled()) return;
            setLiveOrgResults([]);
            setLiveSearchTerm(trimmedSearch);
            if (err instanceof PlatformApiError && err.isAuthorizationError()) {
              setLiveSearchStatus('forbidden');
              setLiveSearchError('Organization search requires the organizations.read permission.');
            } else {
              setLiveSearchStatus('error');
              setLiveSearchError('Unable to search organizations right now.');
            }
          }
        );
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isApiMode, searchOpen, authState, trimmedSearch, canSearchOrgs]);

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

  // Build breadcrumbs strictly from route context (and live-safe labels in API mode)
  const breadcrumbs = buildPlatformBreadcrumbs(pathname, {
    isApiMode,
    mockEntities: isApiMode ? undefined : { organizations, subscriptions, plans },
  });

  const searchResultsOrgs =
    !isApiMode && trimmedSearch && canSearchOrgs
      ? organizations.filter(
          (o) =>
            o.name.toLowerCase().includes(trimmedSearch.toLowerCase()) ||
            o.code.toLowerCase().includes(trimmedSearch.toLowerCase()) ||
            o.subdomain.toLowerCase().includes(trimmedSearch.toLowerCase())
        )
      : [];

  const liveSearchReady =
    isApiMode &&
    searchOpen &&
    authState === 'AUTHENTICATED' &&
    canSearchOrgs &&
    trimmedSearch.length >= 2;

  const searchResultsModules = trimmedSearch
    ? PLATFORM_QUICK_FIND_MODULES.filter(
        (m) =>
          evaluatePlatformRouteAccess({ user, primaryRole, permissions }, m.href).allowed &&
          (m.label.toLowerCase().includes(trimmedSearch.toLowerCase()) ||
            m.category.toLowerCase().includes(trimmedSearch.toLowerCase()) ||
            m.href.toLowerCase().includes(trimmedSearch.toLowerCase()))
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

                  {!isApiMode && searchResultsOrgs.length > 0 && (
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
                              {org.code} • {org.subdomain}
                            </p>
                          </div>
                          <Building2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {isApiMode && trimmedSearch && (
                    <div className="p-1 space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
                        School Organizations (Live API)
                      </div>
                      {!canSearchOrgs ? (
                        <div className="px-2 py-2 text-[11px] text-muted-foreground">
                          Organization search requires the organizations.read permission.
                        </div>
                      ) : trimmedSearch.length < 2 ? (
                        <div className="px-2 py-2 text-[11px] text-muted-foreground">
                          Type at least 2 characters to search live organizations.
                        </div>
                      ) : liveSearchStatus === 'loading' || liveSearchTerm !== trimmedSearch ? (
                        <div className="px-2 py-2 text-[11px] text-muted-foreground">
                          Searching live organizations…
                        </div>
                      ) : liveSearchStatus === 'forbidden' || liveSearchStatus === 'error' ? (
                        <div className="px-2 py-2 text-[11px] text-rose-600 dark:text-rose-400">
                          {liveSearchError || 'Organization search unavailable.'}
                        </div>
                      ) : liveOrgResults.length > 0 ? (
                        liveOrgResults.map((org) => (
                          <button
                            key={org.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              setSearchQuery('');
                              setLiveOrgResults([]);
                              setLiveSearchTerm('');
                              setLiveSearchStatus('idle');
                              router.push(`/organizations/${org.id}`);
                            }}
                            className="w-full text-left p-2 hover:bg-muted rounded-lg cursor-pointer flex items-center justify-between transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-foreground truncate">{org.name}</p>
                              <p className="text-[10px] text-muted-foreground truncate">
                                {org.code} • {org.slug}
                              </p>
                            </div>
                            <Building2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                          </button>
                        ))
                      ) : (
                        <div className="px-2 py-2 text-[11px] text-muted-foreground">
                          No live organizations matched &ldquo;{trimmedSearch}&rdquo;.
                        </div>
                      )}
                    </div>
                  )}

                  {!isApiMode &&
                    searchResultsModules.length === 0 &&
                    searchResultsOrgs.length === 0 &&
                    trimmedSearch && (
                      <div className="p-4 text-center text-muted-foreground text-xs">
                        No workspaces or schools found for &ldquo;{trimmedSearch}&rdquo;
                      </div>
                    )}

                  {isApiMode &&
                    searchResultsModules.length === 0 &&
                    liveSearchReady &&
                    liveSearchTerm === trimmedSearch &&
                    liveSearchStatus === 'success' &&
                    liveOrgResults.length === 0 && (
                      <div className="p-3 text-center text-muted-foreground text-[11px]">
                        No matching workspaces or organizations.
                      </div>
                    )}

                  {!trimmedSearch && (
                    <div className="p-3 text-muted-foreground text-[11px] leading-relaxed">
                      {isApiMode
                        ? 'Search authorized platform workspaces or live tenant organizations (name, code, or slug). Press '
                        : 'Type to search tenant organizations, governance modules, billing, and settings. Press '}
                      <kbd className="px-1 py-0.5 rounded bg-muted text-muted-foreground font-mono text-[10px]">ESC</kbd> to exit.
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Verified environment / mode indicator */}
        {envBadge.isSandbox ? (
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 text-[11px] font-semibold">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{envBadge.label}</span>
          </div>
        ) : (
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 text-[11px] font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
            <span>{envBadge.label}</span>
          </div>
        )}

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
