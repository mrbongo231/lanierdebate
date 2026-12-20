import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPublishedResult,
  createSessionToken,
  handleAdminRequest,
  verifySessionToken,
} from '../netlify/functions/admin.ts';

const ENV = {
  LANIER_ADMIN_PASSWORD: 'coach-secret-password',
  GITHUB_TOKEN: 'github-token',
  GITHUB_REPO: 'lanier-school/lanier-site',
  GITHUB_BRANCH: 'main',
  LANIER_BUILD_HOOK_URL: 'https://api.netlify.com/build_hooks/abc',
};

const SAMPLE_INPUT = {
  title: 'Granite Ridge Middle School Fall Classic',
  date: '2025-10-18',
  teamAwards: [{ label: 'Overall', placement: '3rd' }],
  eventGroups: [
    {
      event: 'Public Forum Debate',
      division: null,
      placements: [{ outcome: 'Quarterfinalists', entrantDisplay: 'Avery Stone' }, { outcome: 'Semifinalists' }],
    },
  ],
};

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function withMockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { calls: FetchCall[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function sessionToken(env: Record<string, string> = ENV): string {
  return createSessionToken(env);
}

function publishRequest(token: string, body: unknown = SAMPLE_INPUT): Request {
  return new Request('https://lanier.example/api/admin?action=publish', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `lanier_admin=${token}`,
      origin: 'https://lanier.example',
    },
    body: JSON.stringify(body),
  });
}

function githubFileResponse(result: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      sha: 'file-sha',
      encoding: 'base64',
      content: Buffer.from(JSON.stringify(result), 'utf8').toString('base64'),
    }),
    { status: 200 },
  );
}

test('admin API is disabled without a password and rejects wrong passwords', async () => {
  const unconfigured = await handleAdminRequest(new Request('https://lanier.example/api/admin?action=session'), {});
  assert.equal(unconfigured.status, 503);

  const wrong = await handleAdminRequest(
    new Request('https://lanier.example/api/admin?action=login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://lanier.example' },
      body: JSON.stringify({ password: 'not-the-password' }),
    }),
    ENV,
  );
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);

  const right = await handleAdminRequest(
    new Request('https://lanier.example/api/admin?action=login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://lanier.example' },
      body: JSON.stringify({ password: ENV.LANIER_ADMIN_PASSWORD }),
    }),
    ENV,
  );
  assert.equal(right.status, 200);
  assert.match(right.headers.get('set-cookie') ?? '', /HttpOnly/u);
  assert.match(right.headers.get('set-cookie') ?? '', /SameSite=Lax/u);
});

test('sessions are signed, expire, and reject tampering', () => {
  const now = Date.parse('2025-11-20T15:00:00Z');
  const token = createSessionToken(ENV, now);
  assert.equal(verifySessionToken(ENV, token, now), true);
  assert.equal(verifySessionToken({ ...ENV, LANIER_ADMIN_PASSWORD: 'other-password' }, token, now), false);
  assert.equal(verifySessionToken(ENV, `${token}x`, now), false);
  assert.equal(verifySessionToken(ENV, token, now + 8 * 24 * 60 * 60 * 1000), false);
  assert.equal(verifySessionToken(ENV, null, now), false);
});

test('publishing requires a signed-in session and same origin', async () => {
  const anonymous = await handleAdminRequest(publishRequest(''), ENV);
  assert.equal(anonymous.status, 401);

  const token = sessionToken();
  const crossOrigin = await handleAdminRequest(
    new Request('https://lanier.example/api/admin?action=publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `lanier_admin=${token}`, origin: 'https://evil.example' },
      body: JSON.stringify(SAMPLE_INPUT),
    }),
    ENV,
  );
  assert.equal(crossOrigin.status, 403);
});

test('publishing saves a validated result JSON file to GitHub and starts a rebuild', async () => {
  const mock = withMockFetch((url, init) => {
    if (url.includes('/contents/migration/approved/results.ndjson')) return new Response('not found', { status: 404 });
    if (url.includes('/contents/migration/published/')) {
      if (init?.method === 'PUT') return new Response(JSON.stringify({ content: { path: 'x' } }), { status: 201 });
      return new Response('not found', { status: 404 });
    }
    if (url === ENV.LANIER_BUILD_HOOK_URL) return new Response('ok', { status: 200 });
    return new Response('not found', { status: 404 });
  });
  try {
    const response = await handleAdminRequest(publishRequest(sessionToken()), ENV);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ok: boolean; slug: string; path: string; buildTriggered: boolean };
    assert.equal(body.ok, true);
    assert.equal(body.slug, '2025-granite-ridge-middle-school-fall-classic');
    assert.equal(body.path, '/results/2025-granite-ridge-middle-school-fall-classic/');
    assert.equal(body.buildTriggered, true);

    const putCall = mock.calls.find((call) => call.init?.method === 'PUT');
    assert.ok(putCall, 'expected a GitHub contents PUT');
    assert.equal(
      putCall.url,
      'https://api.github.com/repos/lanier-school/lanier-site/contents/migration/published/2025-granite-ridge-middle-school-fall-classic.json',
    );
    assert.match(String((putCall.init?.headers as Record<string, string>)?.Authorization), /^Bearer /u);
    const payload = JSON.parse(String(putCall.init?.body)) as { content: string; branch: string; sha?: string; message: string };
    assert.equal(payload.branch, 'main');
    assert.equal(payload.sha, undefined);
    assert.match(payload.message, /Granite Ridge/u);
    const saved = JSON.parse(Buffer.from(payload.content, 'base64').toString('utf8')) as Record<string, unknown>;
    assert.equal(saved.id, 'result-2025-10-18-2025-granite-ridge-middle-school-fall-classic');
    assert.equal(saved.slug, '2025-granite-ridge-middle-school-fall-classic');
    assert.equal(saved.origin, 'coach');
    assert.equal(saved.completeness, 'complete');
    assert.equal(saved.approvedForPublicSite, undefined);
    assert.equal(saved.datePrecision, 'exact');
    assert.equal(saved.startDate, '2025-10-18');
    assert.match(String(saved.postedOn), /^\d{4}-\d{2}-\d{2}$/u);
    const groups = saved.eventGroups as Array<{ placements: Array<Record<string, unknown>> }>;
    assert.equal(groups[0]!.placements.length, 2);
    assert.equal(groups[0]!.placements[0]!.entrantDisplay, 'Avery Stone');
    assert.equal(groups[0]!.placements[1]!.entrantDisplay, null);
    assert.ok(!JSON.stringify(saved).includes('%PDF-'));
  } finally {
    mock.restore();
  }
});

test('publishing updates the same page when the coach posts the same result again', async () => {
  const existing = buildPublishedResult(SAMPLE_INPUT).result;
  const mock = withMockFetch((url, init) => {
    if (url.includes('/contents/migration/approved/results.ndjson')) return new Response('not found', { status: 404 });
    if (url.includes('/contents/migration/published/')) {
      if (init?.method === 'PUT') return new Response('{}', { status: 200 });
      return githubFileResponse(existing as unknown as Record<string, unknown>);
    }
    return new Response('ok', { status: 200 });
  });
  try {
    const response = await handleAdminRequest(publishRequest(sessionToken()), ENV);
    assert.equal(response.status, 200);
    const putCall = mock.calls.find((call) => call.init?.method === 'PUT');
    assert.ok(putCall, 'expected a GitHub contents PUT');
    const payload = JSON.parse(String(putCall.init?.body)) as { sha?: string };
    assert.equal(payload.sha, 'file-sha');
  } finally {
    mock.restore();
  }
});

test('publishing rejects bad names, bad dates, and URL collisions', async () => {
  const token = sessionToken();
  const post = (body: Record<string, unknown>) => handleAdminRequest(publishRequest(token, body), ENV);

  const longName = await post({
    ...SAMPLE_INPUT,
    eventGroups: [{ event: 'Original Oratory', placements: [{ outcome: '1st', entrantDisplay: 'x'.repeat(161) }] }],
  });
  assert.equal(longName.status, 400);

  const badDate = await post({ ...SAMPLE_INPUT, date: '2025-02-30' });
  assert.equal(badDate.status, 400);

  const mock = withMockFetch((url, init) => {
    if (url.includes('/contents/migration/approved/results.ndjson')) {
      return new Response(
        JSON.stringify({
          encoding: 'base64',
          content: Buffer.from(`${JSON.stringify({ id: 'other-id', slug: '2015-other-tournament' })}\n`, 'utf8').toString('base64'),
        }),
        { status: 200 },
      );
    }
    if (url.includes('/contents/migration/published/')) {
      if (init?.method === 'PUT') return new Response('{}', { status: 201 });
      return githubFileResponse({ id: 'other-id', slug: '2025-granite-ridge-middle-school-fall-classic' });
    }
    return new Response('ok', { status: 200 });
  });
  try {
    const collision = await post(SAMPLE_INPUT);
    assert.equal(collision.status, 409);
    assert.ok(!mock.calls.some((call) => call.init?.method === 'PUT'), 'collision must not write');
  } finally {
    mock.restore();
  }
});

test('publishing without GitHub settings stops with a clear message', async () => {
  const noGithub = { LANIER_ADMIN_PASSWORD: ENV.LANIER_ADMIN_PASSWORD };
  const response = await handleAdminRequest(publishRequest(sessionToken(noGithub)), noGithub);
  assert.equal(response.status, 503);
  const body = (await response.json()) as { error: string };
  assert.match(body.error, /GITHUB_TOKEN/u);
  assert.match(body.error, /GITHUB_REPO/u);
});

test('local dev publish writes a result file and builds the page from it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lanier-local-'));
  try {
    mkdirSync(join(root, 'migration/approved'), { recursive: true });
    writeFileSync(
      join(root, 'migration/approved/results.ndjson'),
      `${JSON.stringify({ id: 'archive-1', slug: '2015-klein-oak-tournament' })}\n`,
      'utf8',
    );
    const localEnv = {
      LANIER_ADMIN_PASSWORD: ENV.LANIER_ADMIN_PASSWORD,
      LANIER_LOCAL_PUBLISH_DIR: join(root, '.generated/published'),
      LANIER_LOCAL_ROOT: root,
    };
    const response = await handleAdminRequest(publishRequest(sessionToken(localEnv)), localEnv);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ok: boolean; path: string; message: string };
    assert.equal(body.ok, true);
    assert.match(body.message, /in a moment/u);
    const savedPath = join(root, '.generated/published/2025-granite-ridge-middle-school-fall-classic.json');
    assert.equal(existsSync(savedPath), true);
    const saved = JSON.parse(readFileSync(savedPath, 'utf8')) as {
      id: string;
      origin: string;
      eventGroups: Array<{ placements: Array<{ entrantDisplay: string | null }> }>;
    };
    assert.equal(saved.id, 'result-2025-10-18-2025-granite-ridge-middle-school-fall-classic');
    assert.equal(saved.origin, 'coach');
    assert.equal(saved.eventGroups[0]!.placements[0]!.entrantDisplay, 'Avery Stone');
    assert.equal(saved.eventGroups[0]!.placements[1]!.entrantDisplay, null);

    // A different title that builds the same date+slug would collide if the slug is reused.
    writeFileSync(
      join(root, 'migration/approved/results.ndjson'),
      `${JSON.stringify({ id: 'archive-1', slug: '2015-klein-oak-tournament' })}\n${JSON.stringify({
        id: 'archive-2',
        slug: '2025-granite-ridge-middle-school-fall-classic',
      })}\n`,
      'utf8',
    );
    const collision = await handleAdminRequest(publishRequest(sessionToken(localEnv)), localEnv);
    assert.equal(collision.status, 409);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('deleting a result requires a signed-in session', async () => {
  const response = await handleAdminRequest(
    new Request('https://lanier.example/api/admin?action=delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://lanier.example' },
      body: JSON.stringify({ slug: '2025-granite-ridge-middle-school-fall-classic' }),
    }),
    ENV,
  );
  assert.equal(response.status, 401);
});

test('local dev lists results and deletes both coach files and archive entries', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lanier-delete-'));
  try {
    const archivePath = join(root, 'migration/approved/results.ndjson');
    mkdirSync(join(root, 'migration/approved'), { recursive: true });
    mkdirSync(join(root, '.generated/published'), { recursive: true });
    writeFileSync(
      archivePath,
      `${JSON.stringify({ id: 'archive-1', slug: '2015-klein-oak-tournament', title: 'Klein Oak Tournament', archiveYear: 2015, completeness: 'complete' })}\n`,
      'utf8',
    );
    writeFileSync(
      join(root, '.generated/published/2025-bad-test-classic.json'),
      JSON.stringify({ id: 'result-bad', slug: '2025-bad-test-classic', title: 'Bad Test Classic', archiveYear: 2025, completeness: 'partial' }),
      'utf8',
    );
    const localEnv = {
      LANIER_ADMIN_PASSWORD: ENV.LANIER_ADMIN_PASSWORD,
      LANIER_LOCAL_PUBLISH_DIR: join(root, '.generated/published'),
      LANIER_LOCAL_ROOT: root,
    };
    const token = sessionToken(localEnv);
    const get = (action: string) =>
      handleAdminRequest(
        new Request(`https://lanier.example/api/admin?action=${action}`, {
          headers: { cookie: `lanier_admin=${token}` },
        }),
        localEnv,
      );
    const postDelete = (slug: unknown) =>
      handleAdminRequest(
        new Request('https://lanier.example/api/admin?action=delete', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: `lanier_admin=${token}`,
            origin: 'https://lanier.example',
          },
          body: JSON.stringify({ slug }),
        }),
        localEnv,
      );

    const listing = (await (await get('results')).json()) as {
      ok: boolean;
      results: Array<{ slug: string; incomplete: boolean; source: string }>;
    };
    assert.equal(listing.ok, true);
    const bad = listing.results.find((entry) => entry.slug === '2025-bad-test-classic');
    assert.ok(bad);
    assert.equal(bad.incomplete, true);
    assert.equal(bad.source, 'published');
    assert.ok(listing.results.some((entry) => entry.slug === '2015-klein-oak-tournament' && entry.source === 'archive'));

    const deletePublished = await postDelete('2025-bad-test-classic');
    assert.equal(deletePublished.status, 200);
    assert.equal(existsSync(join(root, '.generated/published/2025-bad-test-classic.json')), false);

    const deleteArchive = await postDelete('2015-klein-oak-tournament');
    assert.equal(deleteArchive.status, 200);
    assert.equal(readFileSync(archivePath, 'utf8').trim(), '');

    const missing = await postDelete('2025-not-there');
    assert.equal(missing.status, 404);
    const badSlug = await postDelete('../escape');
    assert.equal(badSlug.status, 400);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('publishing to GitHub deletes the result file and archive line and starts a rebuild', async () => {
  const built = buildPublishedResult(SAMPLE_INPUT);
  const slug = built.slug;
  const archiveText = `${JSON.stringify({ id: 'archive-1', slug: '2015-klein-oak-tournament', title: 'Klein Oak' })}\n${JSON.stringify({ id: built.id, slug, title: built.result.title })}\n`;
  const mock = withMockFetch((url, init) => {
    if (url.includes('/contents/migration/approved/results.ndjson')) {
      if (init?.method === 'PUT') return new Response('{}', { status: 200 });
      return new Response(
        JSON.stringify({
          sha: 'archive-sha',
          encoding: 'base64',
          content: Buffer.from(archiveText, 'utf8').toString('base64'),
        }),
        { status: 200 },
      );
    }
    if (url.includes(`/contents/migration/published/${slug}.json`)) {
      if (init?.method === 'DELETE') return new Response('{}', { status: 200 });
      return Response.json({ sha: 'file-sha', encoding: 'base64', content: Buffer.from(JSON.stringify(built.result), 'utf8').toString('base64') });
    }
    if (url === ENV.LANIER_BUILD_HOOK_URL) return new Response('ok', { status: 200 });
    return new Response('ok', { status: 200 });
  });
  try {
    const response = await handleAdminRequest(
      new Request('https://lanier.example/api/admin?action=delete', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `lanier_admin=${sessionToken()}`,
          origin: 'https://lanier.example',
        },
        body: JSON.stringify({ slug }),
      }),
      ENV,
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ok: boolean; message: string; buildTriggered: boolean };
    assert.equal(body.ok, true);
    assert.equal(body.buildTriggered, true);
    assert.match(body.message, /rebuild/u);
    const deleteCall = mock.calls.find((call) => call.init?.method === 'DELETE');
    assert.ok(deleteCall, 'expected a GitHub contents DELETE');
    assert.match(deleteCall.url, new RegExp(`/contents/migration/published/${slug}\\.json$`, 'u'));
    assert.equal(JSON.parse(String(deleteCall.init?.body)).sha, 'file-sha');
    const archivePut = mock.calls.find((call) => call.init?.method === 'PUT' && call.url.endsWith('/migration/approved/results.ndjson'));
    assert.ok(archivePut, 'expected the archive file to be rewritten');
    const archivePayload = JSON.parse(String(archivePut.init?.body)) as { content: string; sha: string };
    assert.equal(archivePayload.sha, 'archive-sha');
    assert.equal(Buffer.from(archivePayload.content, 'base64').toString('utf8').trim(), archiveText.split('\n')[0]);
    assert.ok(mock.calls.some((call) => call.url === ENV.LANIER_BUILD_HOOK_URL && call.init?.method === 'POST'));
  } finally {
    mock.restore();
  }
});

test('a result without a date is filed under the current year and marked partial', () => {
  const built = buildPublishedResult(
    { ...SAMPLE_INPUT, date: null },
    new Date('2025-11-20T15:00:00Z'),
  );
  assert.equal(built.result.datePrecision, 'unknown');
  assert.equal(built.result.archiveYear, 2025);
  assert.equal(built.result.completeness, 'partial');
  assert.equal(built.result.origin, 'coach');
});
