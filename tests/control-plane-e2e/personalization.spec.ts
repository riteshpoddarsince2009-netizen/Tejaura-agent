import { expect, test } from '@playwright/test';

import { sampleOverview } from '../fixtures/overview.ts';

const overview = sampleOverview();

const profile = {
  owner_id: overview.owner.owner_id,
  preferred_name: null,
  language: 'en',
  timezone: 'UTC',
  communication_style: 'warm_direct',
  response_length: 'balanced',
  explanation_level: 'contextual',
  interaction_preferences: {
    voice_first: false,
    show_suggestions: true,
    keyboard_first: false,
  },
  ui_preferences: {
    density: 'comfortable',
    reduce_motion: false,
    compact_summaries: false,
  },
  work_habits: {
    planning_style: 'structured',
    focus_hours: null,
    pinned_project_ids: [],
  },
  goals: [],
  project_preferences: [],
  configured: false,
  version: 0,
  created_at: null,
  updated_at: null,
};

const emptyRules = {
  owner_id: overview.owner.owner_id,
  content: '',
  version: 0,
  created_at: null,
  updated_at: null,
  is_empty: true,
};

const memoryEntry = {
  entry_id: 'ctx_e2e_owner_1',
  owner_id: overview.owner.owner_id,
  scope: 'owner',
  project_id: null,
  mission_id: null,
  conversation_id: null,
  agent_id: null,
  title: 'Working hours',
  content: 'Prefers deep work in the morning.',
  tags: ['owner'],
  sensitivity: 'internal',
  source: 'owner',
  confidence: 0.9,
  memory_category: 'owner',
  verification_status: 'confirmed',
  superseded_by: null,
  expires_at: null,
  version: 1,
  created_at: '2026-11-20T09:00:00.000Z',
  updated_at: '2026-11-20T09:00:00.000Z',
};

test.beforeEach(async ({ page }) => {
  let currentProfile: Omit<typeof profile, 'updated_at'> & { updated_at: string | null } = profile;
  let currentRules: Omit<typeof emptyRules, 'updated_at'> & { updated_at: string | null } = emptyRules;
  let rulesHistory: Array<{
    version_id: string;
    owner_id: string;
    version: number;
    content: string;
    created_at: string;
    source: string;
  }> = [];

  await page.route('**/*', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith('/api/')) {
      await route.fallback();
      return;
    }
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (pathname === '/api/auth/status') {
      await json({
        ok: true,
        initialized: true,
        authenticated: true,
        embedded_frame: false,
        owner: overview.owner,
      });
      return;
    }
    if (pathname === '/api/system/overview') {
      await json(overview);
      return;
    }
    if (pathname === '/api/tasks') {
      await json({ ok: true, tasks: [] });
      return;
    }
    if (pathname === '/api/approvals') {
      await json({ ok: true, approvals: [] });
      return;
    }
    if (pathname === '/api/schedules') {
      await json({ ok: true, schedules: [] });
      return;
    }
    if (pathname === '/api/agents') {
      await json({ ok: true, agents: [], total: 0, limit: 50, offset: 0 });
      return;
    }
    if (pathname === '/api/models') {
      await json({
        ok: true,
        primary_runtime: 'airllm',
        models: [],
        compute_nodes: [],
        trusted_endpoints: [],
      });
      return;
    }
    if (pathname === '/api/audit') {
      await json({ ok: true, events: [] });
      return;
    }
    if (pathname === '/api/stage46/projects') {
      await json({ ok: true, projects: [] });
      return;
    }
    if (pathname === '/api/v1/conversations' && request.method() === 'GET') {
      await json({
        ok: true,
        conversations: [
          {
            conversation_id: 'conv_history_1',
            owner_id: overview.owner.owner_id,
            title: 'Continuity check',
            project_id: null,
            agent_id: null,
            message_count: 2,
            archived: false,
            created_at: '2026-11-20T10:00:00.000Z',
            updated_at: '2026-11-20T11:00:00.000Z',
            version: 1,
          },
        ],
        next_cursor: null,
        has_more: false,
      });
      return;
    }
    if (pathname === '/api/v1/conversations/conv_history_1/summary') {
      await json({
        ok: true,
        data: {
          summary: {
            conversation_id: 'conv_history_1',
            title: 'Continuity check',
            message_count: 2,
            last_message_at: '2026-11-20T11:00:00.000Z',
            last_user_message: 'Continue the plan from yesterday.',
            last_assistant_message: 'The next step is the launch brief.',
            last_status: 'complete',
            has_unresolved_turn: false,
          },
        },
      });
      return;
    }
    if (pathname === '/api/v1/personalization/overview') {
      await json({
        ok: true,
        data: {
          profile: currentProfile,
          suggestions: [],
          observations: [],
          memory_counts: {
            owner: 1,
            project: 0,
            business: 0,
            conversation: 0,
            operational: 0,
            rules: currentRules.is_empty ? 0 : 1,
          },
          rules: currentRules,
          conflicts: [],
        },
      });
      return;
    }
    if (pathname === '/api/v1/personalization/profile' && request.method() === 'PUT') {
      const body = request.postDataJSON() as Record<string, unknown>;
      currentProfile = {
        ...currentProfile,
        ...body,
        version: currentProfile.version + 1,
        configured: true,
        updated_at: '2026-11-22T12:00:00.000Z',
      };
      await json({ ok: true, data: currentProfile });
      return;
    }
    if (pathname === '/api/v1/personalization/rules' && request.method() === 'GET') {
      await json({ ok: true, data: { rules: currentRules, history: rulesHistory } });
      return;
    }
    if (pathname === '/api/v1/personalization/rules' && request.method() === 'PUT') {
      const body = request.postDataJSON() as { content: string };
      currentRules = {
        ...currentRules,
        content: body.content,
        version: currentRules.version + 1,
        is_empty: body.content.trim().length === 0,
        updated_at: '2026-11-22T12:00:00.000Z',
      };
      rulesHistory = [
        {
          version_id: `rule_version_${currentRules.version}`,
          owner_id: overview.owner.owner_id,
          version: currentRules.version,
          content: currentRules.content,
          created_at: '2026-11-22T12:00:00.000Z',
          source: 'owner',
        },
        ...rulesHistory,
      ];
      await json({ ok: true, data: { rules: currentRules, conflicts: [] } });
      return;
    }
    if (pathname === '/api/v1/personalization/memory') {
      const category = new URL(request.url()).searchParams.get('category');
      await json({
        ok: true,
        data: {
          entries: category === 'project' ? [] : [memoryEntry],
          counts: {
            owner: 1,
            project: 0,
            business: 0,
            conversation: 0,
            operational: 0,
            rules: currentRules.is_empty ? 0 : 1,
          },
          rules: currentRules,
          conflicts: [],
        },
      });
      return;
    }
    await json({ ok: false, code: 'NOT_FOUND', error: `Unhandled ${pathname}` }, 404);
  });
});

test('owner can open personalisation, write rules, and review memory', async ({ page }) => {
  await page.goto('/#/settings/personalization');
  await expect(page.getByRole('heading', { name: 'Personalisation', level: 1 })).toBeVisible();
  await expect(page.getByText('Nothing written yet')).toBeVisible();

  await page.getByPlaceholder('What should TEJAURA call you?').fill('Aarav');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status')).toContainText('Saved. TEJAURA will use this');

  await page.getByRole('button', { name: /Rules & Regulations/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Rules & Regulations', level: 1 })).toBeVisible();
  const rules = page.getByRole('textbox', { name: 'Rules and regulations' });
  await expect(rules).toHaveValue('');
  await rules.fill('Keep responses direct.');
  await page.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByRole('status')).toContainText('Saved. This version is now in history.');
  await expect(page.getByText('Version 1')).toBeVisible();

  await page.goto('/#/settings/memory');
  await expect(page.getByRole('heading', { name: 'Memory', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Working hours' })).toBeVisible();
  await expect(page.getByText('Prefers deep work in the morning.')).toBeVisible();
  await page.goto('/#/settings/rules');
  await expect(page.getByRole('button', { name: 'Rules & Regulations', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.goto('/#/settings/personalization');
});

test('history exposes conversation search, summaries, and mission tab', async ({ page }) => {
  await page.goto('/#/intelligence');
  await page.getByRole('button', { name: 'Conversation history' }).click();
  await expect(page.getByRole('dialog', { name: 'Conversation history' })).toBeVisible();
  await expect(page.getByPlaceholder('Search conversations and missions')).toBeVisible();
  await page.getByRole('tab', { name: 'Missions' }).click();
  await expect(page.getByText('No missions yet.')).toBeVisible();
  await page.getByRole('tab', { name: 'Chats' }).click();
  await page.getByRole('button', { name: /Continuity check/ }).click();
  await page.getByRole('button', { name: 'Open conversation history' }).click();
  const drawer = page.getByRole('dialog', { name: 'Conversation history' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Last known context')).toBeVisible();
  await expect(drawer.getByText('Continue the plan from yesterday.')).toBeVisible();
});
