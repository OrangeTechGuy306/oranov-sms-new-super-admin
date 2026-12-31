import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildOversightAggregateCsv,
  OVERSIGHT_DOMAIN_CONFIG,
} from '@/components/oversight/OversightDomainLiveView';
import {
  CANONICAL_PLATFORM_MFA_REQUIRED_ROLES,
  CANONICAL_PLATFORM_PERMISSIONS,
  CANONICAL_PLATFORM_ROLES,
} from '@/lib/iam/canonicalCatalog';
import { evaluatePlatformRouteAccess, resolvePlatformRoutePolicy } from '@/lib/iam/rbac';
import { INITIAL_PLATFORM_ROLES } from '@/lib/iam/fixtures';

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('Phase SA-13 — Final Super Admin Acceptance & Security Invariants', () => {
  describe('1. SA-GAP-003: Standalone Oversight Pages API/Mock Isolation', () => {
    const pages: Array<{ file: string; domain: string; perm: string }> = [
      { file: 'app/student-oversight/page.tsx', domain: 'students', perm: 'oversight.students.read' },
      { file: 'app/academic-oversight/page.tsx', domain: 'academics', perm: 'oversight.academics.read' },
      { file: 'app/examination-governance/page.tsx', domain: 'examinations', perm: 'governance.examinations.read' },
    ];

    for (const p of pages) {
      it(`gates ${p.file} mock view behind non-production non-api mode and renders OversightDomainLiveView`, () => {
        const src = readSource(p.file);
        assert.match(src, /process\.env\.NODE_ENV\s*!==\s*'production'/);
        assert.match(src, /getPlatformDataSourceMode\(\)\s*!==\s*'api'/);
        assert.ok(
          src.includes(`<OversightDomainLiveView domain="${p.domain}" />`),
          `${p.file} must render OversightDomainLiveView for domain "${p.domain}"`
        );
        const cfg = OVERSIGHT_DOMAIN_CONFIG[p.domain as keyof typeof OVERSIGHT_DOMAIN_CONFIG];
        assert.equal(cfg.readPermission, p.perm);
      });
    }

    it('keeps OversightDomainLiveView strictly Zero-PII, formula-safe, and free of legacy fixtures/storage/fetch', () => {
      const code = stripComments(readSource('components/oversight/OversightDomainLiveView.tsx'));
      assert.ok(code.includes('platformDataGovernanceApi.getOversightStudents'));
      assert.ok(code.includes('platformDataGovernanceApi.getOversightAcademics'));
      assert.ok(code.includes('platformDataGovernanceApi.getOversightExaminations'));
      assert.ok(!code.includes('getStudentOversight'));
      assert.ok(!code.includes('getAcademicOversight'));
      assert.ok(!code.includes('getExaminationGovernance'));
      assert.ok(!/\bfetch\s*\(/.test(code));
      assert.ok(!/\blocalStorage\./.test(code));
      assert.ok(!/\bsessionStorage\./.test(code));
      assert.ok(!code.includes('usePlatformStore'));
      assert.ok(!code.includes('dangerouslySetInnerHTML'));
      assert.ok(code.includes('SA-GAP-005'));
      assert.ok(code.includes('TD-SA12-008'));
    });

    it('produces formula-safe Zero-PII loaded-page CSV exports across all 3 oversight domains', () => {
      const studentsCsv = buildOversightAggregateCsv(
        'students',
        [
          {
            kind: 'students',
            tenantId: '01950000-0000-7000-8000-000000000001',
            organizationName: '=cmd|"/C calc"!A0',
            lifecycleStatus: 'ACTIVE',
            studentsCount: 120,
            admissionApplicationsCount: 15,
            isReporting: false,
          },
        ],
        { page: 1, limit: 50, search: '', generatedAt: '2026-12-31T08:00:00.000Z' }
      );
      assert.ok(studentsCsv.includes('Zero-PII Loaded-Page Export'));
      assert.ok(studentsCsv.includes('TD-SA12-008'));
      assert.ok(studentsCsv.includes('"\'=cmd|""/C calc""!A0"'));
      assert.ok(!studentsCsv.includes('"=cmd'));

      const academicsCsv = buildOversightAggregateCsv(
        'academics',
        [
          {
            kind: 'academics',
            tenantId: '01950000-0000-7000-8000-000000000002',
            organizationName: '+School Alpha',
            academicSessionsCount: 3,
            academicClassesCount: 24,
            isReporting: false,
          },
        ],
        { page: 1, limit: 50, search: 'Alpha', generatedAt: '2026-12-31T08:00:00.000Z' }
      );
      assert.ok(academicsCsv.includes('"\'+School Alpha"'));
      assert.ok(academicsCsv.includes('client-filtered'));

      const examsCsv = buildOversightAggregateCsv(
        'examinations',
        [
          {
            kind: 'examinations',
            tenantId: '01950000-0000-7000-8000-000000000003',
            organizationName: '@Formula Academy',
            assessmentsCount: 9,
            isReporting: false,
          },
        ],
        { page: 1, limit: 50, search: '', generatedAt: '2026-12-31T08:00:00.000Z' }
      );
      assert.ok(examsCsv.includes('"\'@Formula Academy"'));
    });
  });

  describe('2. SA-GAP-011: /support Route Policy Least-Privilege Tightening', () => {
    it('removes legacy non-support permission keys from /support', () => {
      const policy = resolvePlatformRoutePolicy('/support');
      assert.ok(policy);
      assert.deepEqual(policy.anyPermissions, [
        'support.tickets.read',
        'support.tickets.manage',
      ]);
    });

    it('denies custom actors holding only organizations.update, tenants.campuses.manage, or platform.settings.update', () => {
      for (const perm of [
        'organizations.update',
        'tenants.campuses.manage',
        'platform.settings.update',
      ]) {
        const decision = evaluatePlatformRouteAccess(
          {
            user: { id: 'custom-1', name: 'Scoped Operator', role: 'custom_role', status: 'ACTIVE' },
            primaryRole: 'custom_role',
            permissions: [perm],
          },
          '/support'
        );
        assert.equal(decision.allowed, false, `/support must deny actor with only ${perm}`);
      }
    });

    it('preserves /support access for all 8 legitimate canonical roles and denies billing_admin', () => {
      for (const role of INITIAL_PLATFORM_ROLES) {
        const decision = evaluatePlatformRouteAccess(
          {
            user: { id: `u-${role.id}`, name: role.name, role: role.id, status: 'ACTIVE' },
            primaryRole: role.id,
            permissions: [...role.permissions],
          },
          '/support'
        );
        const expected = role.id !== 'billing_admin';
        assert.equal(decision.allowed, expected, `Unexpected /support decision for ${role.id}`);
      }
    });
  });

  describe('3. Global Platform Client, IAM Parity & Withheld Endpoint Guardrails', () => {
    it('maintains single raw fetch() in platformApiClient.ts with CSRF and forbidden tenant headers', () => {
      const dirs = ['app', 'components', 'hooks', 'lib'];
      const hits: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.(ts|tsx)$/.test(entry.name)) {
            const code = stripComments(fs.readFileSync(full, 'utf8'));
            if (/\bfetch\s*\(/.test(code)) {
              hits.push(path.relative(process.cwd(), full));
            }
          }
        }
      };
      for (const d of dirs) walk(path.join(process.cwd(), d));
      assert.deepEqual(hits, ['lib/api/platformApiClient.ts']);

      const clientSrc = readSource('lib/api/platformApiClient.ts');
      assert.ok(clientSrc.includes('X-CSRF-Token'));
      assert.ok(clientSrc.includes('sms_platform_csrf'));
      assert.ok(clientSrc.includes('x-tenant-id'));
      assert.ok(clientSrc.includes('x-organization-id'));
      assert.ok(clientSrc.includes('credentials: "include"'));
    });

    it('never invokes withheld dangerous endpoints from live UI components', () => {
      const dirs = ['app', 'components', 'hooks'];
      const forbidden = ['/monitoring/sweep', '/support-inspect', '/reconnect'];
      const hits: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.(ts|tsx)$/.test(entry.name)) {
            const code = stripComments(fs.readFileSync(full, 'utf8'));
            for (const f of forbidden) {
              if (code.includes(`platformApiClient.post`) && code.includes(f)) {
                hits.push(`${path.relative(process.cwd(), full)}:${f}`);
              }
            }
          }
        }
      };
      for (const d of dirs) walk(path.join(process.cwd(), d));
      assert.deepEqual(hits, []);

      const sysHealthApi = stripComments(readSource('lib/api/platformSystemHealthApi.ts'));
      assert.ok(!/post\s*<[^>]*>\(\s*["'`]\/monitoring\/sweep/.test(sysHealthApi));
      const dgApi = stripComments(readSource('lib/api/platformDataGovernanceApi.ts'));
      assert.ok(!dgApi.includes('platformApiClient.get<unknown>(\n      DATA_GOVERNANCE_API_ENDPOINTS.withheldSupportInspect'));
    });

    it('keeps canonical IAM catalog locked to 69 permissions (68 active + 1 deprecated), 9 roles, and 6 MFA-mandatory roles', () => {
      assert.equal(CANONICAL_PLATFORM_PERMISSIONS.length, 69);
      const deprecated = CANONICAL_PLATFORM_PERMISSIONS.filter((p) => p.isDeprecated);
      assert.deepEqual(
        deprecated.map((p) => p.key),
        ['tenants.provisioning.simulate']
      );
      assert.equal(CANONICAL_PLATFORM_ROLES.length, 9);
      assert.equal(CANONICAL_PLATFORM_MFA_REQUIRED_ROLES.size, 6);
    });
  });
});
