import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { operatorInstaller, developmentTarget, previewTarget } from '@runeditrun/rer/operator-installer';
import { selectLocalState } from '@runeditrun/rer/local/state';
import { commandAdapter as createCommandAdapter } from '@runeditrun/rer/adapter';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { localPortability } from '@runeditrun/rer/portability';
import * as model from './ui/seed.mjs';

export { selectLocalState };
const lifecycle = operatorInstaller({
 database: 'foundation', features: model.features,
 async prepare({ root, input, store }) {
  // export and import run prepare without answers; the saved branding stays.
  if (input.APP_NAME === undefined && input.PRIMARY_COLOR === undefined) return;
  await store.step('Saving application branding');
  const path = join(root, 'src/branding.json');
  const existing = await readFile(path, 'utf8');
  const branding = JSON.parse(existing);
  const updated = JSON.stringify({
   ...branding,
   name: input.APP_NAME ?? branding.name,
   primaryColor: input.PRIMARY_COLOR ?? branding.primaryColor,
  }, null, 2) + '\n';
  if (updated !== existing) await writeFile(path, updated);
 },
});
export const adapter = lifecycle;
export const { install } = lifecycle;
export const commandAdapter = createCommandAdapter(lifecycle, {
 dev: developmentTarget, preview: previewTarget, verify: ['pnpm', ['run', 'verify:app']], deploy: ownerDeploy('deploy.json', lifecycle),
 mailOffSignIn: 'rer signin',
 // Keep value-free bs_retired and agent_door_retired_refs in archives. Replay aliases are private.
 portability: localPortability({ database: 'foundation', policy: { excludeTables: ['agent_door_state','agent_door_agents','agent_door_installer_grants','agent_door_calls','agent_door_replay_aliases','agent_door_approvals','agent_door_reviews','agent_door_usage','agent_door_relay','bs_settings','bs_team','bs_assert','buoy_portal_grants','buoy_portal_recipients','buoy_health_webhook_subscriptions', 'buoy_health_webhook_accounts', 'buoy_health_webhook_deliveries', 'buoy_health_webhook_attempts', 'buoy_onboarding_grants','buoy_onboarding_portal_reminders','buoy_onboarding_reschedules','buoy_configuration_accounts','buoy_configuration_drafts','buoy_integration_receipts','buoy_integration_minutes','buoy_integration_tokens','buoy_ai_schedules','buoy_ai_settings','buoy_ai_minutes','buoy_report_shares','buoy_dashboard_shares','buoy_role_assignments','buoy_billing_webhook_credentials','buoy_agent_tokens','buoy_usage_credentials','buoy_inapp_credentials','buoy_inapp_journey_authority','buoy_connection_credentials','buoy_playbook_credentials','buoy_nps_reply_keys','buoy_playbook_intake_limits','buoy_assertions'], product: 'customer-success/buoy', requiredConfiguration: ['OWNER_EMAIL', 'SESSION_SECRET', 'SETUP_TOKEN', 'AUTH_ORIGIN', 'MAIL_PROVIDER', 'MAIL_FROM'] }, transient: ['local runtime caches and logs'] }),
 setup: { manifestFile: 'rer-setup.json' }, browserModule: 'scripts/installer/ui/seed.mjs',
 // The run site (rer build --site, rer deploy --site, RER_SITE): pages from
 // edition identity and Run data, written to an ignored folder; its domain is in deploy-site.json.
 site: { entry: 'src/site/pages.ts', output: 'dist/site', declaration: 'deploy-site.json' },
 // Local dev identity: the local-only Worker entry, the build output rer build
 // scans for the dev layer, and the kept end-to-end email-link test.
 devIdentity: { entry: 'src/server.dev.ts', output: ['dist'], emailLinkTest: 'tests/email-link.mjs' },
 localOnlyKeys: ['RER_DEV_ORIGIN', 'RER_DEV_IDENTITY'],
 product: model.product.name, input: { names: { email: 'OWNER_EMAIL', name: 'displayName' }, async defaults(root) { const branding = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8')); return { APP_NAME: branding.name, PRIMARY_COLOR: branding.primaryColor }; } },
});
