import { kvGetShared, kvSetShared } from '@/lib/db/kv';
import {
  type AdapterResult,
  type NormalizedJobRecord,
  type ProviderHealthDetail,
  isJobExpiredOrMalformed,
  normalizeLocationAndRegion,
  sanitizeExternalUrl,
} from './_providers';

/**
 * LinkedIn Job Search API (Fantastic.jobs on RapidAPI): internships posted on
 * LinkedIn in the last 7 days. The free plan allows 250 jobs a month, so it is
 * fetched once a week, alternating UAE and India, and each listing is kept for
 * 30 days or until its closing date.
 */
const HOST = 'linkedin-job-search-api.p.rapidapi.com';
const CACHE_KEY = 'shared:linkedin-interns';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const PER_FETCH = Math.max(1, Number(process.env.LINKEDIN_JOBS_PER_WEEK) || 55);
const LOCATIONS = ['"United Arab Emirates"', '"India"'];

type Pooled = NormalizedJobRecord & { fetchedAt: number };

function mapItem(item: Record<string, unknown>): NormalizedJobRecord | null {
  const title = String(item.title || '').trim();
  const company = String(item.organization || '').trim();
  const url = sanitizeExternalUrl(item.url);
  if (!title || !company || !url) return null;
  const located = Array.isArray(item.locations_derived) ? String(item.locations_derived[0] || '') : '';
  const remote = item.ai_work_arrangement === 'Remote Solely' || item.location_type === 'TELECOMMUTE';
  const workMode: 'Remote' | 'Hybrid' | 'On-site' = remote ? 'Remote' : item.ai_work_arrangement === 'Hybrid' ? 'Hybrid' : 'On-site';
  const loc = normalizeLocationAndRegion(located, title, workMode);
  const description = String(item.description_text || '').replace(/\s+/g, ' ').trim().slice(0, 480);
  const posted = item.date_posted ? new Date(String(item.date_posted)) : null;
  const skills = Array.isArray(item.ai_key_skills) ? (item.ai_key_skills as unknown[]).map(String).slice(0, 8) : [];
  const responsibilities = Array.isArray(item.ai_core_responsibilities)
    ? [String(item.ai_core_responsibilities[0] || '')].filter(Boolean)
    : typeof item.ai_core_responsibilities === 'string'
      ? [item.ai_core_responsibilities]
      : [];
  return {
    id: `linkedin-${item.id}`,
    title,
    company,
    companyLogo: typeof item.organization_logo === 'string' ? item.organization_logo : null,
    location: loc.location,
    city: loc.city,
    country: loc.country,
    regionTag: loc.regionTag,
    workMode,
    employmentType: 'Internship',
    salaryRange: 'Salary Not Disclosed by Employer',
    description: description ? `${description}...` : `${title} at ${company} (${loc.location}).`,
    responsibilities,
    skills,
    postedAt: posted ? posted.toISOString().slice(0, 10) : 'Recently',
    postedTimestamp: posted?.getTime(),
    sourceUrl: url,
    applicationUrl: url,
    source: 'LinkedIn',
  } as NormalizedJobRecord;
}

export async function fetchLinkedInInternships(fetchImpl: typeof fetch = fetch): Promise<AdapterResult> {
  const apiKey = process.env.LINKEDIN_JOBS_API_KEY || process.env.JSEARCH_API_KEY || process.env.RAPIDAPI_KEY || '';
  const start = Date.now();
  const health: ProviderHealthDetail = {
    id: 'linkedin',
    name: 'LinkedIn internships (Fantastic.jobs)',
    status: apiKey ? 'degraded' : 'unconfigured',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: true,
    configured: Boolean(apiKey),
    gccCoverage: 'Native UAE/GCC',
  };
  if (!apiKey) return { jobs: [], health };

  const cached = await kvGetShared<{ jobs: Pooled[]; cursor?: number }>(CACHE_KEY).catch(() => null);
  const now = Date.now();
  const keep = (list: Pooled[]) =>
    list.filter((j) => now - j.fetchedAt < KEEP_MS && !isJobExpiredOrMalformed(j));

  if (cached && now - new Date(cached.updatedAt).getTime() < WEEK_MS) {
    const jobs = keep(cached.value.jobs ?? []);
    return {
      jobs,
      health: { ...health, status: 'ok', latencyMs: Date.now() - start, jobsReturned: jobs.length, lastSyncedAt: cached.updatedAt, note: 'Fetched weekly to stay within the plan limit' },
    };
  }

  const cursor = cached?.value.cursor ?? 0;
  const location = LOCATIONS[cursor % LOCATIONS.length];
  const params = new URLSearchParams({
    time_frame: '7d',
    limit: String(PER_FETCH),
    offset: '0',
    description_format: 'text',
    title: 'intern OR internship OR trainee',
    location,
  });
  let fresh: Pooled[] = [];
  let note: string | undefined;
  try {
    const res = await fetchImpl(`https://${HOST}/active-jb?${params}`, {
      headers: { 'x-rapidapi-key': apiKey, 'x-rapidapi-host': HOST },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      fresh = (Array.isArray(data) ? data : [])
        .map((item: Record<string, unknown>) => mapItem(item))
        .filter((j: NormalizedJobRecord | null): j is NormalizedJobRecord => Boolean(j))
        .map((j: NormalizedJobRecord) => ({ ...j, fetchedAt: now }));
    } else {
      note = res.status === 429 ? 'LinkedIn monthly limit reached (HTTP 429)' : `LinkedIn API returned HTTP ${res.status}`;
    }
  } catch {
    note = 'LinkedIn API did not respond';
  }

  const ids = new Set(fresh.map((j) => j.id));
  const jobs = [...fresh, ...keep(cached?.value.jobs ?? []).filter((j) => !ids.has(j.id))];
  // Advance even on failure so a bad week does not retry on every request.
  kvSetShared(CACHE_KEY, { jobs, cursor: cursor + 1 });
  return {
    jobs,
    health: {
      ...health,
      status: jobs.length ? 'ok' : 'degraded',
      latencyMs: Date.now() - start,
      jobsReturned: jobs.length,
      lastSyncedAt: new Date().toISOString(),
      note,
    },
  };
}
