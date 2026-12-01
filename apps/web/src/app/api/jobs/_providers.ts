import { kvGetShared, kvSetShared } from '@/lib/db/kv';
/**
 * Jobora AI — Multi-Provider Job Aggregation & Normalization Engine
 *
 * Supported Providers:
 * 1. Remotive (Public REST API — No Auth required, active)
 * 2. Arbeitnow (Public REST API — No Auth required, active)
 * 3. Greenhouse GCC & MENA Direct Employer Feeds (Public Official ATS JSON — Careem, Tamara, Deliveroo, Cloudflare, OKX, Elastic, Databricks, MongoDB — No Auth required, active)
 * 4. Jobicy (Public REST API — No Auth required, active)
 * 5. Himalayas (Public REST API — No Auth required, active)
 * 6. JSearch / OpenWeb Ninja (RapidAPI / Direct REST — Requires JSEARCH_API_KEY, covers UAE/GCC/Global via Google for Jobs index)
 * 7. Adzuna (Official REST API — Requires ADZUNA_APP_ID & ADZUNA_APP_KEY; supports UK/US/EU/AU/IN/SG/ZA; does NOT natively cover UAE/GCC)
 *
 * Restricted / Partner-Only Platforms (NOT fabricated or scraped):
 * - LinkedIn: No public Job Search API exists (Talent Solutions Job Posting API is outbound-only for vetted partners).
 * - Indeed: Public Job Search API deprecated & shut down; Indeed Apply / Job Sync require B2B partner approval.
 * - Glassdoor: Legacy public API discontinued (HTTP 410 Gone); enterprise partner-only.
 * - Bayt: Enterprise ATS / Talentera partner integration only; no public self-serve search API.
 * - NaukriGulf: Info Edge commercial recruiter / Resdex subscription required; no public search API.
 */

export type JobProviderId =
  | 'remotive'
  | 'arbeitnow'
  | 'greenhouse_gcc'
  | 'jobicy'
  | 'himalayas'
  | 'jsearch'
  | 'adzuna'
  | 'employer_boards';

export type ProviderHealthState =
  | 'ok'
  | 'degraded'
  | 'rate_limited'
  | 'unconfigured'
  | 'partner_required';

export interface ProviderHealthDetail {
  id: string;
  name: string;
  status: ProviderHealthState;
  latencyMs: number | null;
  jobsReturned: number;
  lastSyncedAt: string | null;
  requiresCredentials: boolean;
  configured: boolean;
  gccCoverage: 'Native UAE/GCC' | 'India + UAE Employers' | 'Global + Remote' | 'Non-GCC Markets Only' | 'Partner Restricted';
  note?: string;
}

export interface NormalizedJobRecord {
  id: string;
  title: string;
  company: string;
  companyLogo?: string | null;
  location: string;
  city?: string;
  country?: string;
  regionTag: 'UAE' | 'Saudi Arabia' | 'Qatar' | 'GCC / MENA' | 'India' | 'Remote' | 'Global';
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  employmentType: string;
  salaryRange: string;
  description: string;
  responsibilities: string[];
  skills: string[];
  postedAt: string;
  postedTimestamp?: number;
  sourceUrl: string;
  applicationUrl: string;
  source: string;
  recruiterEmail?: string;
  recruiterName?: string;
}

export function stripHtml(html: string): string {
  return String(html || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeExternalUrl(url: unknown, fallback = ''): string {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Infers the most accurate city, country, and display location from both the raw location field and job title.
 * Fixes cases where an employer lists "Dubai, United Arab Emirates" as the default board location for a role
 * explicitly titled "Business Development Manager - Abu Dhabi" or "Territory Account Executive, Qatar [Hybrid]".
 */
export function normalizeLocationAndRegion(
  rawLocation: string,
  title: string,
  workMode: string
): {
  location: string;
  city: string;
  country: string;
  regionTag: 'UAE' | 'Saudi Arabia' | 'Qatar' | 'GCC / MENA' | 'India' | 'Remote' | 'Global';
} {
  const combined = `${title} ${rawLocation}`.toLowerCase();
  const locClean = (rawLocation || '').trim();

  if (/\babu dhabi\b/.test(combined)) {
    return {
      location: 'Abu Dhabi, United Arab Emirates',
      city: 'Abu Dhabi',
      country: 'United Arab Emirates',
      regionTag: 'UAE',
    };
  }
  if (/\bsharjah\b/.test(combined)) {
    return {
      location: 'Sharjah, United Arab Emirates',
      city: 'Sharjah',
      country: 'United Arab Emirates',
      regionTag: 'UAE',
    };
  }
  if (/\bdubai\b/.test(combined)) {
    return {
      location: 'Dubai, United Arab Emirates',
      city: 'Dubai',
      country: 'United Arab Emirates',
      regionTag: 'UAE',
    };
  }
  if (/\b(uae|united arab emirates|emirati)\b/.test(combined)) {
    return {
      location:
        locClean && !locClean.toLowerCase().includes('hybrid')
          ? locClean
          : 'United Arab Emirates',
      city: 'Dubai / Abu Dhabi',
      country: 'United Arab Emirates',
      regionTag: 'UAE',
    };
  }
  if (/\briyadh\b/.test(combined)) {
    return {
      location: 'Riyadh, Saudi Arabia',
      city: 'Riyadh',
      country: 'Saudi Arabia',
      regionTag: 'Saudi Arabia',
    };
  }
  if (/\bjeddah\b/.test(combined)) {
    return {
      location: 'Jeddah, Saudi Arabia',
      city: 'Jeddah',
      country: 'Saudi Arabia',
      regionTag: 'Saudi Arabia',
    };
  }
  const eastern = combined.match(/\b(dammam|khobar|al khobar|dhahran)\b/);
  if (eastern) {
    const city = { dammam: 'Dammam', khobar: 'Al Khobar', 'al khobar': 'Al Khobar', dhahran: 'Dhahran' }[eastern[1]] || 'Dammam';
    return { location: `${city}, Saudi Arabia`, city, country: 'Saudi Arabia', regionTag: 'Saudi Arabia' };
  }
  if (/\b(saudi arabia|saudi|ksa)\b/.test(combined)) {
    return {
      location: 'Riyadh, Saudi Arabia',
      city: 'Riyadh',
      country: 'Saudi Arabia',
      regionTag: 'Saudi Arabia',
    };
  }
  if (/\b(doha|qatar)\b/.test(combined)) {
    return {
      location: 'Doha, Qatar',
      city: 'Doha',
      country: 'Qatar',
      regionTag: 'Qatar',
    };
  }
  if (/\b(kuwait)\b/.test(combined)) {
    return {
      location: 'Kuwait City, Kuwait',
      city: 'Kuwait City',
      country: 'Kuwait',
      regionTag: 'GCC / MENA',
    };
  }
  if (/\b(oman|muscat)\b/.test(combined)) {
    return {
      location: 'Muscat, Oman',
      city: 'Muscat',
      country: 'Oman',
      regionTag: 'GCC / MENA',
    };
  }
  if (/\b(bahrain|manama)\b/.test(combined)) {
    return {
      location: 'Manama, Bahrain',
      city: 'Manama',
      country: 'Bahrain',
      regionTag: 'GCC / MENA',
    };
  }
  if (/\b(amman|jordan)\b/.test(combined)) {
    return {
      location: 'Amman, Jordan',
      city: 'Amman',
      country: 'Jordan',
      regionTag: 'GCC / MENA',
    };
  }
  const wider: Array<[RegExp, string, string]> = [
    [/\b(cairo|giza|alexandria|egypt)\b/, 'Cairo', 'Egypt'],
    [/\b(beirut|lebanon)\b/, 'Beirut', 'Lebanon'],
    [/\b(casablanca|rabat|morocco)\b/, 'Casablanca', 'Morocco'],
    [/\b(tunis|tunisia)\b/, 'Tunis', 'Tunisia'],
  ];
  for (const [re, defaultCity, country] of wider) {
    const m = combined.match(re);
    if (m) {
      const named = m[1] === country.toLowerCase() ? defaultCity : m[1].charAt(0).toUpperCase() + m[1].slice(1);
      return { location: `${named}, ${country}`, city: named, country, regionTag: 'GCC / MENA' };
    }
  }
  if (/\b(mena|gcc)\b/.test(combined)) {
    return {
      location: locClean || 'MENA / GCC Region',
      city: 'GCC',
      country: 'GCC / MENA',
      regionTag: 'GCC / MENA',
    };
  }
  const indiaCity = combined.match(
    /\b(bengaluru|bangalore|mumbai|pune|hyderabad|gurugram|gurgaon|new delhi|delhi|noida|chennai|kolkata|ahmedabad|lucknow|jaipur|kochi|indore|coimbatore|chandigarh)\b/
  );
  if (indiaCity || /\bindia\b/.test(combined)) {
    const raw = indiaCity?.[1] || '';
    const city =
      { bangalore: 'Bengaluru', gurgaon: 'Gurugram', 'new delhi': 'New Delhi' }[raw] ||
      (raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'India');
    return {
      location: raw ? `${city}, India` : locClean || 'India',
      city,
      country: 'India',
      regionTag: 'India',
    };
  }
  if (locClean.toLowerCase().includes('remote') || workMode.toLowerCase() === 'remote') {
    return {
      location: locClean || 'Remote',
      city: 'Remote',
      country: locClean || 'Global',
      regionTag: 'Remote',
    };
  }

  const parts = locClean.split(',').map((p) => p.trim());
  return {
    location: locClean || 'Global',
    city: parts[0] || 'Global',
    country: parts[parts.length - 1] || 'Global',
    regionTag: 'Global',
  };
}

export function classifyRegionTag(
  location: string,
  workMode: string,
  title = ''
): 'UAE' | 'Saudi Arabia' | 'Qatar' | 'GCC / MENA' | 'India' | 'Remote' | 'Global' {
  return normalizeLocationAndRegion(location, title, workMode).regionTag;
}

export function extractSkillsFromText(title: string, description: string, tags: string[] = []): string[] {
  const cleanTags = tags
    .map((t) => String(t || '').trim())
    .filter((t) => t.length > 1 && t.length <= 32);
  if (cleanTags.length >= 3) {
    return Array.from(new Set(cleanTags)).slice(0, 6);
  }

  const corpus = `${title} ${description}`.toLowerCase();
  const dictionary = [
    'TypeScript',
    'React',
    'Next.js',
    'Python',
    'Node.js',
    'Go',
    'Java',
    'Kubernetes',
    'AWS',
    'Docker',
    'SQL',
    'Data Science',
    'Machine Learning',
    'AI Systems',
    'Product Management',
    'Product Design',
    'Figma',
    'Design Systems',
    'Fintech',
    'Growth Strategy',
    'B2B Sales',
    'Account Management',
    'Operations',
    'Analytics',
    'Cloud Architecture',
    'Cybersecurity',
    'GraphQL',
  ];

  const matched = dictionary.filter((skill) => corpus.includes(skill.toLowerCase()));
  const combined = Array.from(new Set([...cleanTags, ...matched]));
  // No filler: when a listing names no recognisable skills, it has none.
  return combined.slice(0, 6);
}

export { isTechRole } from '@/lib/jobFields';

/** Reads the job type from the title first: boards often label internships only there. */
export function inferEmploymentType(title: string, raw: unknown): string {
  if (/\b(intern|internship|trainee|apprentice|co-?op)\b/i.test(title)) return 'Internship';
  return normalizeEmploymentType(raw);
}

export function normalizeEmploymentType(raw: unknown): string {
  const s = String(raw || '').toLowerCase();
  if (s.includes('part')) return 'Part-Time';
  if (s.includes('contract') || s.includes('freelance')) return 'Contract';
  if (s.includes('intern')) return 'Internship';
  return 'Full-Time';
}

/**
 * Correctly parses numeric Unix timestamps (seconds or milliseconds) as well as ISO 8601 strings.
 * Prevents the `new Date("1792313716000")` Invalid Date bug in JavaScript.
 */
export function parseJobTimestamp(dateInput: unknown): Date | null {
  if (dateInput === null || dateInput === undefined || dateInput === '') return null;
  if (typeof dateInput === 'number') {
    const ms = dateInput < 1e12 ? dateInput * 1000 : dateInput;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const str = String(dateInput).trim();
  if (/^\d+$/.test(str)) {
    const num = Number(str);
    const ms = num < 1e12 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatRelativeDate(dateInput: unknown): string {
  const parsed = parseJobTimestamp(dateInput);
  if (!parsed) return 'Recently';
  const diffHours = Math.max(1, Math.floor((Date.now() - parsed.getTime()) / (1000 * 60 * 60)));
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 30) return `${diffDays}d ago`;
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function isJobExpiredOrMalformed(job: {
  title?: string;
  company?: string;
  sourceUrl?: string;
  applicationUrl?: string;
  postedTimestamp?: number;
}): boolean {
  if (!job.title || job.title.trim().length < 2) return true;
  if (!job.company || job.company.trim().length < 2) return true;
  if (!job.sourceUrl || !job.sourceUrl.startsWith('http')) return true;
  if (!job.applicationUrl || !job.applicationUrl.startsWith('http')) return true;
  // Filter out listings older than 120 days if timestamp is known
  if (job.postedTimestamp) {
    const ageDays = (Date.now() - job.postedTimestamp) / (1000 * 60 * 60 * 24);
    if (ageDays > 120) return true;
  }
  return false;
}

export async function fetchWithTimeout(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {},
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { timeoutMs = 4200, ...rest } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...rest, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface AdapterResult {
  jobs: NormalizedJobRecord[];
  health: ProviderHealthDetail;
}

/**
 * 1. Remotive Public Adapter (Preserved & Hardened)
 * Attribution: Links directly to Remotive job URL per Remotive API terms.
 */
export async function fetchRemotiveJobs(
  query: string,
  fetchImpl: typeof fetch = fetch
): Promise<AdapterResult> {
  const start = Date.now();
  const baseHealth: ProviderHealthDetail = {
    id: 'remotive',
    name: 'Remotive Live API',
    status: 'degraded',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: false,
    configured: true,
    gccCoverage: 'Global + Remote',
  };

  try {
    const remotiveUrl = query
      ? `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(query)}&limit=25`
      : 'https://remotive.com/api/remote-jobs?limit=25';
    const res = await fetchWithTimeout(remotiveUrl, { timeoutMs: 3800 }, fetchImpl);
    const latencyMs = Date.now() - start;

    if (res.status === 429) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'rate_limited', latencyMs, note: 'Rate limit reached (HTTP 429)' },
      };
    }
    if (!res.ok) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'degraded', latencyMs, note: `HTTP ${res.status}` },
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.jobs) ? data.jobs.slice(0, 20) : [];
    const jobs: NormalizedJobRecord[] = rawList
      .map((item: Record<string, unknown>): NormalizedJobRecord => {
        const title = String(item.title || '').trim();
        const company = String(item.company_name || '').trim();
        const rawLoc = String(item.candidate_required_location || 'Remote');
        const locMeta = normalizeLocationAndRegion(rawLoc, title, 'Remote');
        const cleanDesc = stripHtml(String(item.description || '')).slice(0, 480);
        const url = sanitizeExternalUrl(item.url);
        const tags = Array.isArray(item.tags) ? (item.tags as string[]) : [];
        const parsedDate = parseJobTimestamp(item.publication_date);

        return {
          id: `remotive-${item.id}`,
          title,
          company,
          companyLogo: typeof item.company_logo === 'string' ? item.company_logo : null,
          location: locMeta.location,
          city: locMeta.city,
          country: locMeta.country,
          regionTag: locMeta.regionTag,
          workMode: 'Remote',
          employmentType: normalizeEmploymentType(item.job_type),
          salaryRange: String(item.salary || '').trim() || 'Salary Not Disclosed by Employer',
          description: cleanDesc ? `${cleanDesc}...` : 'Remote opportunity via Remotive.',
          responsibilities: [
            `Deliver high-impact solutions as ${title} at ${company}.`,
            'Collaborate asynchronously with distributed engineering and product teams.',
            'Write clean, maintainable, well-tested production code and documentation.',
          ],
          skills: extractSkillsFromText(title, cleanDesc, tags),
          postedAt: formatRelativeDate(item.publication_date),
          postedTimestamp: parsedDate?.getTime(),
          sourceUrl: url,
          applicationUrl: url,
          source: 'Remotive',
          recruiterName: `${company} Talent Team`,
        };
      })
      .filter((j: NormalizedJobRecord, i: number, all: NormalizedJobRecord[]) => !isJobExpiredOrMalformed(j) && all.findIndex((x) => x.id === j.id) === i);

    if (jobs.length) kvSetShared('shared:adzuna-v2', { jobs });
    return {
      jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs,
        jobsReturned: jobs.length,
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      jobs: [],
      health: {
        ...baseHealth,
        status: 'degraded',
        latencyMs: Date.now() - start,
        note: err instanceof Error ? err.message : 'Timeout or network error',
      },
    };
  }
}

/**
 * 2. Arbeitnow Public Adapter (Preserved & Fixed Unix Timestamp Parsing)
 */
export async function fetchArbeitnowJobs(fetchImpl: typeof fetch = fetch): Promise<AdapterResult> {
  const start = Date.now();
  const baseHealth: ProviderHealthDetail = {
    id: 'arbeitnow',
    name: 'Arbeitnow Tech API',
    status: 'degraded',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: false,
    configured: true,
    gccCoverage: 'Global + Remote',
  };

  try {
    const res = await fetchWithTimeout(
      'https://www.arbeitnow.com/api/job-board-api',
      { timeoutMs: 3800 },
      fetchImpl
    );
    const latencyMs = Date.now() - start;

    if (res.status === 429) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'rate_limited', latencyMs, note: 'Rate limit reached (HTTP 429)' },
      };
    }
    if (!res.ok) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'degraded', latencyMs, note: `HTTP ${res.status}` },
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.data) ? data.data.slice(0, 25) : [];
    const jobs: NormalizedJobRecord[] = rawList
      .map((item: Record<string, unknown>): NormalizedJobRecord => {
        const title = String(item.title || '').trim();
        const company = String(item.company_name || '').trim();
        const rawLoc = String(item.location || 'Remote / Europe');
        const workMode: 'Remote' | 'Hybrid' = item.remote ? 'Remote' : 'Hybrid';
        const locMeta = normalizeLocationAndRegion(rawLoc, title, workMode);
        const cleanDesc = stripHtml(String(item.description || '')).slice(0, 480);
        const url = sanitizeExternalUrl(item.url);
        const tags = Array.isArray(item.tags) ? (item.tags as string[]) : [];
        const parsedDate = parseJobTimestamp(item.created_at);

        return {
          id: `arbeitnow-${item.slug}`,
          title,
          company,
          companyLogo: null,
          location: locMeta.location,
          city: locMeta.city,
          country: locMeta.country,
          regionTag: locMeta.regionTag,
          workMode,
          employmentType: 'Full-Time',
          salaryRange: 'Salary Not Disclosed by Employer',
          description: cleanDesc ? `${cleanDesc}...` : 'Live opportunity via Arbeitnow.',
          responsibilities: [
            `Own core deliverables for ${title} at ${company}.`,
            'Partner with cross-functional stakeholders to ship measurable outcomes.',
          ],
          skills: extractSkillsFromText(title, cleanDesc, tags),
          postedAt: formatRelativeDate(item.created_at),
          postedTimestamp: parsedDate?.getTime(),
          sourceUrl: url,
          applicationUrl: url,
          source: 'Arbeitnow',
          recruiterName: `${company} Recruiting`,
        };
      })
      .filter((j: NormalizedJobRecord, i: number, all: NormalizedJobRecord[]) => !isJobExpiredOrMalformed(j) && all.findIndex((x) => x.id === j.id) === i);

    if (jobs.length) kvSetShared('shared:adzuna-v2', { jobs });
    return {
      jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs,
        jobsReturned: jobs.length,
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      jobs: [],
      health: {
        ...baseHealth,
        status: 'degraded',
        latencyMs: Date.now() - start,
        note: err instanceof Error ? err.message : 'Timeout or network error',
      },
    };
  }
}

/**
 * 3. Official Greenhouse Public ATS Feeds for UAE, GCC & Global Tech Employers
 * Pulls live, verifiable roles directly from official Greenhouse public JSON boards:
 * - Careem (Dubai, Amman)
 * - Tamara (Dubai, Riyadh)
 * - Deliveroo Middle East (Dubai, Abu Dhabi, Kuwait)
 * - Binance (Dubai / UAE)
 * - Cloudflare (UAE, Saudi Arabia, Qatar, Oman)
 * - OKX MENA (Dubai)
 * - Elastic (Dubai, Saudi Arabia)
 * - Databricks (Dubai)
 * - MongoDB (Dubai / KSA)
 */
const GCC_GREENHOUSE_BOARDS = [
  { slug: 'careem', company: 'Careem', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 15 },
  { slug: 'tamara', company: 'Tamara', defaultLocation: 'Riyadh, Saudi Arabia', maxRoles: 25 },
  { slug: 'deliveroo', company: 'Deliveroo Middle East', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 25 },
  { slug: 'binance', company: 'Binance UAE', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 40 },
  { slug: 'cloudflare', company: 'Cloudflare', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 6 },
  { slug: 'okx', company: 'OKX MENA', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 6 },
  { slug: 'elastic', company: 'Elastic', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 5 },
  { slug: 'databricks', company: 'Databricks', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 3 },
  { slug: 'mongodb', company: 'MongoDB', defaultLocation: 'Dubai, United Arab Emirates', maxRoles: 3 },
];

export async function fetchGreenhouseGccJobs(
  fetchImpl: typeof fetch = fetch
): Promise<AdapterResult> {
  const start = Date.now();
  const baseHealth: ProviderHealthDetail = {
    id: 'greenhouse_gcc',
    name: 'UAE & GCC Employer ATS (Careem, Tamara, Deliveroo, Cloudflare, OKX, Elastic, Databricks, MongoDB)',
    status: 'degraded',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: false,
    configured: true,
    gccCoverage: 'Native UAE/GCC',
  };

  try {
    const boardPromises = GCC_GREENHOUSE_BOARDS.map(async (board) => {
      const url = `https://boards-api.greenhouse.io/v1/boards/${board.slug}/jobs?content=true`;
      const res = await fetchWithTimeout(url, { timeoutMs: 4500 }, fetchImpl);
      if (!res.ok) return [];
      const data = await res.json();
      const rawJobs = Array.isArray(data?.jobs) ? data.jobs : [];

      // Filter strictly for genuine UAE, Saudi Arabia, Qatar, Kuwait, Oman, Bahrain, or Jordan roles
      // Use word-boundary regex to prevent false positives like "Romania" matching "oman"
      const gccRegex =
        /\b(dubai|abu dhabi|sharjah|uae|united arab emirates|emirati|riyadh|jeddah|saudi arabia|saudi|ksa|qatar|doha|kuwait|oman|muscat|bahrain|manama|amman|jordan)\b/i;

      const gccFiltered = rawJobs.filter((j: Record<string, unknown>) => {
        const locObj = j.location as { name?: string } | undefined;
        const locName = String(locObj?.name || '');
        const titleStr = String(j.title || '');
        const combined = `${titleStr} ${locName}`;
        // Exclude roles explicitly located in Europe/UK/US that merely mention EMEA/Africa in title
        if (/\b(london|paris|romania|bucharest|poland|dublin|amsterdam)\b/i.test(locName)) {
          return false;
        }
        return gccRegex.test(combined);
      });

      // Prioritize engineering, product, data, design, and commercial diversity before slicing
      const sorted = [...gccFiltered].sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
        const aTech = /\b(engineer|developer|scientist|product|designer|architect|security|data|ai)\b/i.test(
          String(a.title || '')
        )
          ? 0
          : 1;
        const bTech = /\b(engineer|developer|scientist|product|designer|architect|security|data|ai)\b/i.test(
          String(b.title || '')
        )
          ? 0
          : 1;
        return aTech - bTech;
      });

      return sorted
        .slice(0, board.maxRoles)
        .map((item: Record<string, unknown>): NormalizedJobRecord => {
          const title = String(item.title || '').trim();
          const locObj = item.location as { name?: string } | undefined;
          const rawLoc = String(locObj?.name || board.defaultLocation);
          const workMode: 'Remote' | 'Hybrid' | 'On-site' = rawLoc.toLowerCase().includes('remote')
            ? 'Remote'
            : 'Hybrid';
          const locMeta = normalizeLocationAndRegion(rawLoc, title, workMode);
          const cleanDesc = stripHtml(String(item.content || '')).slice(0, 480);
          const url = sanitizeExternalUrl(item.absolute_url);
          const parsedDate = parseJobTimestamp(item.updated_at);

          return {
            id: `gh-${board.slug}-${item.id}`,
            title,
            company: board.company,
            companyLogo: null,
            location: locMeta.location,
            city: locMeta.city,
            country: locMeta.country,
            regionTag: locMeta.regionTag,
            workMode,
            employmentType: 'Full-Time',
            salaryRange: 'Salary Not Disclosed by Employer',
            description: cleanDesc
              ? `${cleanDesc}...`
              : `Official ${board.company} opportunity in ${locMeta.location}.`,
            responsibilities: [
              `Drive high-impact execution as ${title} at ${board.company} (${locMeta.location}).`,
              'Collaborate with regional product, engineering, and commercial teams across the GCC.',
              'Deliver measurable customer and operational outcomes in a high-growth MENA market.',
            ],
            skills: extractSkillsFromText(title, cleanDesc),
            postedAt: formatRelativeDate(item.updated_at),
            postedTimestamp: parsedDate?.getTime(),
            sourceUrl: url,
            applicationUrl: url,
            source: `Greenhouse (${board.company})`,
            recruiterName: `${board.company} Talent Acquisition`,
          };
        })
        .filter((j: NormalizedJobRecord) => !isJobExpiredOrMalformed(j));
    });

    const settled = await Promise.allSettled(boardPromises);
    const jobs: NormalizedJobRecord[] = [];
    for (const res of settled) {
      if (res.status === 'fulfilled') {
        jobs.push(...res.value);
      }
    }

    const latencyMs = Date.now() - start;
    if (jobs.length === 0) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'degraded', latencyMs, note: 'No GCC ATS jobs returned' },
      };
    }

    return {
      jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs,
        jobsReturned: jobs.length,
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      jobs: [],
      health: {
        ...baseHealth,
        status: 'degraded',
        latencyMs: Date.now() - start,
        note: err instanceof Error ? err.message : 'Network error',
      },
    };
  }
}

/**
 * 4. Jobicy Public Remote Jobs API Adapter
 */
export async function fetchJobicyJobs(
  query: string,
  fetchImpl: typeof fetch = fetch
): Promise<AdapterResult> {
  const start = Date.now();
  const baseHealth: ProviderHealthDetail = {
    id: 'jobicy',
    name: 'Jobicy Global API',
    status: 'degraded',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: false,
    configured: true,
    gccCoverage: 'Global + Remote',
  };

  try {
    const url = query
      ? `https://jobicy.com/api/v2/remote-jobs?count=25&tag=${encodeURIComponent(query)}`
      : 'https://jobicy.com/api/v2/remote-jobs?count=25';
    const res = await fetchWithTimeout(url, { timeoutMs: 3800 }, fetchImpl);
    const latencyMs = Date.now() - start;

    if (res.status === 429) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'rate_limited', latencyMs, note: 'Rate limit (429)' },
      };
    }
    if (!res.ok) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'degraded', latencyMs, note: `HTTP ${res.status}` },
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.jobs) ? data.jobs.slice(0, 25) : [];
    const jobs: NormalizedJobRecord[] = rawList
      .map((item: Record<string, unknown>): NormalizedJobRecord => {
        const title = stripHtml(String(item.jobTitle || '')).trim();
        const company = stripHtml(String(item.companyName || '')).trim();
        const rawLoc = String(item.jobGeo || 'Remote (Worldwide)');
        const locMeta = normalizeLocationAndRegion(rawLoc, title, 'Remote');
        const cleanDesc = stripHtml(String(item.jobExcerpt || item.jobDescription || '')).slice(0, 480);
        const jobUrl = sanitizeExternalUrl(item.url);
        const parsedDate = parseJobTimestamp(item.pubDate);

        let salaryRange = 'Salary Not Disclosed by Employer';
        if (item.annualSalaryMin && item.annualSalaryMax) {
          const currency = String(item.salaryCurrency || 'USD');
          salaryRange = `${currency} ${Number(item.annualSalaryMin).toLocaleString()} – ${Number(
            item.annualSalaryMax
          ).toLocaleString()}`;
        }

        const industryTags = Array.isArray(item.jobIndustry)
          ? (item.jobIndustry as string[]).map((t) => stripHtml(t))
          : [];

        return {
          id: `jobicy-${item.id}`,
          title,
          company,
          companyLogo: typeof item.companyLogo === 'string' ? item.companyLogo : null,
          location: locMeta.location,
          city: locMeta.city,
          country: locMeta.country,
          regionTag: locMeta.regionTag,
          workMode: 'Remote',
          employmentType: normalizeEmploymentType(
            Array.isArray(item.jobType) ? item.jobType[0] : item.jobType
          ),
          salaryRange,
          description: cleanDesc ? `${cleanDesc}...` : `Remote role at ${company} via Jobicy.`,
          responsibilities: [
            `Lead execution for ${title} at ${company}.`,
            'Collaborate with distributed global teams across timezones.',
          ],
          skills: extractSkillsFromText(title, cleanDesc, industryTags),
          postedAt: formatRelativeDate(item.pubDate),
          postedTimestamp: parsedDate?.getTime(),
          sourceUrl: jobUrl,
          applicationUrl: jobUrl,
          source: 'Jobicy',
          recruiterName: `${company} Hiring Team`,
        };
      })
      .filter((j: NormalizedJobRecord, i: number, all: NormalizedJobRecord[]) => !isJobExpiredOrMalformed(j) && all.findIndex((x) => x.id === j.id) === i);

    if (jobs.length) kvSetShared('shared:adzuna-v2', { jobs });
    return {
      jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs,
        jobsReturned: jobs.length,
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      jobs: [],
      health: {
        ...baseHealth,
        status: 'degraded',
        latencyMs: Date.now() - start,
        note: err instanceof Error ? err.message : 'Timeout or network error',
      },
    };
  }
}

/**
 * 5. Himalayas Public Remote Jobs API Adapter (Fixed Unix Timestamp Parsing)
 */
export async function fetchHimalayasJobs(fetchImpl: typeof fetch = fetch): Promise<AdapterResult> {
  const start = Date.now();
  const baseHealth: ProviderHealthDetail = {
    id: 'himalayas',
    name: 'Himalayas Remote API',
    status: 'degraded',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: false,
    configured: true,
    gccCoverage: 'Global + Remote',
  };

  try {
    const res = await fetchWithTimeout(
      'https://himalayas.app/jobs/api?limit=20',
      { timeoutMs: 3800 },
      fetchImpl
    );
    const latencyMs = Date.now() - start;

    if (res.status === 429) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'rate_limited', latencyMs, note: 'Rate limit (429)' },
      };
    }
    if (!res.ok) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'degraded', latencyMs, note: `HTTP ${res.status}` },
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.jobs) ? data.jobs.slice(0, 20) : [];
    const jobs: NormalizedJobRecord[] = rawList
      .map((item: Record<string, unknown>, idx: number): NormalizedJobRecord => {
        const title = String(item.title || '').trim();
        const company = String(item.companyName || '').trim();
        const locRestr = Array.isArray(item.locationRestrictions)
          ? (item.locationRestrictions as string[]).join(', ')
          : '';
        const rawLoc = locRestr || 'Remote (Global / EMEA)';
        const locMeta = normalizeLocationAndRegion(rawLoc, title, 'Remote');
        const cleanDesc = stripHtml(String(item.excerpt || item.description || '')).slice(0, 480);
        const appUrl = sanitizeExternalUrl(item.applicationLink || item.guid);
        const parsedDate = parseJobTimestamp(item.pubDate);

        let salaryRange = 'Salary Not Disclosed by Employer';
        if (item.minSalary && item.maxSalary) {
          const currency = String(item.currency || 'USD');
          salaryRange = `${currency} ${Number(item.minSalary).toLocaleString()} – ${Number(
            item.maxSalary
          ).toLocaleString()}`;
        }

        const categories = Array.isArray(item.categories) ? (item.categories as string[]) : [];

        return {
          id: `himalayas-${item.guid ? String(item.guid).split('/').pop() : idx}`,
          title,
          company,
          companyLogo: typeof item.companyLogo === 'string' ? item.companyLogo : null,
          location: locMeta.location,
          city: locMeta.city,
          country: locMeta.country,
          regionTag: locMeta.regionTag,
          workMode: 'Remote',
          employmentType: normalizeEmploymentType(item.employmentType),
          salaryRange,
          description: cleanDesc ? `${cleanDesc}...` : `Remote role at ${company} via Himalayas.`,
          responsibilities: [
            `Deliver key milestones as ${title} at ${company}.`,
            'Operate with high autonomy in a remote-first engineering culture.',
          ],
          skills: extractSkillsFromText(title, cleanDesc, categories),
          postedAt: formatRelativeDate(item.pubDate),
          postedTimestamp: parsedDate?.getTime(),
          sourceUrl: appUrl,
          applicationUrl: appUrl,
          source: 'Himalayas',
          recruiterName: `${company} Talent Team`,
        };
      })
      .filter((j: NormalizedJobRecord, i: number, all: NormalizedJobRecord[]) => !isJobExpiredOrMalformed(j) && all.findIndex((x) => x.id === j.id) === i);

    if (jobs.length) kvSetShared('shared:adzuna-v2', { jobs });
    return {
      jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs,
        jobsReturned: jobs.length,
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      jobs: [],
      health: {
        ...baseHealth,
        status: 'degraded',
        latencyMs: Date.now() - start,
        note: err instanceof Error ? err.message : 'Timeout or network error',
      },
    };
  }
}

/**
 * Searches run against JSearch (Google for Jobs: LinkedIn, Bayt, company sites
 * and more). Every field is covered by rotating through field x place searches:
 * a few new searches a day (the free plan allows 200 a month), with results kept
 * for two weeks so the pool of open internships builds up over time.
 */
const JSEARCH_FIELDS = [
  'software engineering', 'data science and analytics', 'marketing', 'finance and accounting',
  'business development and sales', 'human resources', 'graphic design and UI UX', 'operations and supply chain',
  'civil and mechanical engineering', 'electrical engineering', 'law and legal', 'healthcare and pharmacy',
  'media and content writing', 'hospitality and tourism', 'architecture and interior design', 'consulting',
  'banking', 'cybersecurity', 'product management', 'research', 'education', 'customer service', 'real estate', 'event management',
];
const JSEARCH_PLACES: Array<{ place: string; country: string }> = [
  { place: 'Dubai', country: 'ae' },
  { place: 'Abu Dhabi', country: 'ae' },
  { place: 'India', country: 'in' },
];
const JSEARCH_SEARCHES: Array<{ query: string; country: string; types?: string }> = [
  { query: 'internship in Dubai', country: 'ae', types: 'INTERN' },
  { query: 'internship in Bengaluru', country: 'in', types: 'INTERN' },
  { query: 'marketing jobs in Dubai', country: 'ae', types: 'FULLTIME' },
  { query: 'finance jobs in Dubai', country: 'ae', types: 'FULLTIME' },
  { query: 'accounting jobs in Dubai', country: 'ae', types: 'FULLTIME' },
  { query: 'IT jobs in Dubai', country: 'ae', types: 'FULLTIME' },
  { query: 'AI engineer jobs in Dubai', country: 'ae', types: 'FULLTIME' },
  { query: 'cybersecurity jobs in Dubai', country: 'ae', types: 'FULLTIME' },
  ...JSEARCH_FIELDS.flatMap((field) =>
    JSEARCH_PLACES.map((p) => ({ query: `${field} internship in ${p.place}`, country: p.country, types: 'INTERN' }))
  ),
];
const JSEARCH_PER_DAY = Math.max(1, Number(process.env.JSEARCH_SEARCHES_PER_DAY) || 6);
const JSEARCH_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const JSEARCH_CACHE_KEY = 'shared:jsearch:v3';
const JSEARCH_DAY_MS = 20 * 60 * 60 * 1000;

function mapJSearchItem(item: Record<string, unknown>, idx: number): NormalizedJobRecord {
  const title = String(item.job_title || '').trim();
  const company = String(item.employer_name || '').trim();
  const city = String(item.job_city || '');
  const COUNTRY_NAMES: Record<string, string> = { AE: 'United Arab Emirates', IN: 'India', SA: 'Saudi Arabia', QA: 'Qatar' };
  const rawCountry = String(item.job_country || '');
  const country = COUNTRY_NAMES[rawCountry.toUpperCase()] || rawCountry;
  const isRemote = Boolean(item.job_is_remote);
  const workMode: 'Remote' | 'Hybrid' | 'On-site' = isRemote ? 'Remote' : 'On-site';
  const locMeta = normalizeLocationAndRegion([city, country].filter(Boolean).join(', '), title, workMode);
  const cleanDesc = stripHtml(String(item.job_description || '')).slice(0, 480);
  const applyUrl = sanitizeExternalUrl(item.job_apply_link || item.job_google_link);
  const parsedDate = parseJobTimestamp(item.job_posted_at_datetime_utc);
  let salaryRange = 'Salary Not Disclosed by Employer';
  if (item.job_min_salary && item.job_max_salary) {
    const currency = String(item.job_salary_currency || '');
    salaryRange = `${currency} ${Number(item.job_min_salary).toLocaleString()} – ${Number(item.job_max_salary).toLocaleString()}`.trim();
  }
  return {
    id: `jsearch-${item.job_id || idx}`,
    title,
    company,
    companyLogo: typeof item.employer_logo === 'string' ? item.employer_logo : null,
    location: locMeta.location,
    city: locMeta.city,
    country: locMeta.country,
    regionTag: locMeta.regionTag,
    workMode,
    employmentType: inferEmploymentType(title, normalizeEmploymentType(item.job_employment_type)),
    salaryRange,
    description: cleanDesc ? `${cleanDesc}...` : `${title} at ${company} (${locMeta.location}).`,
    // Only what the listing itself says; nothing is filled in.
    responsibilities: [],
    skills: extractSkillsFromText(title, cleanDesc, Array.isArray(item.job_required_skills) ? (item.job_required_skills as string[]) : []),
    postedAt: formatRelativeDate(item.job_posted_at_datetime_utc),
    postedTimestamp: parsedDate?.getTime(),
    sourceUrl: applyUrl,
    applicationUrl: applyUrl,
    source: `JSearch (${String(item.job_publisher || 'Google for Jobs')})`,
  } as NormalizedJobRecord;
}

/**
 * 6. JSearch API Adapter (RapidAPI or OpenWeb Ninja).
 * Requires server-side JSEARCH_API_KEY (and JSEARCH_API_HOST for OpenWeb Ninja).
 */
export async function fetchJSearchJobs(
  _query: string,
  _locationFilter: string,
  fetchImpl: typeof fetch = fetch
): Promise<AdapterResult> {
  const apiKey = process.env.JSEARCH_API_KEY || process.env.RAPIDAPI_KEY || '';
  const apiHost = process.env.JSEARCH_API_HOST || 'jsearch.p.rapidapi.com';
  const start = Date.now();

  const baseHealth: ProviderHealthDetail = {
    id: 'jsearch',
    name: 'JSearch: internships and graduate roles (Google for Jobs)',
    status: apiKey ? 'degraded' : 'unconfigured',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: true,
    configured: Boolean(apiKey),
    gccCoverage: 'Native UAE/GCC',
    note: apiKey ? undefined : 'Set JSEARCH_API_KEY in the server environment to add internships from Google for Jobs.',
  };
  if (!apiKey) return { jobs: [], health: baseHealth };

  // Shared 24-hour cache: every instance reuses one day's searches.
  type Pooled = NormalizedJobRecord & { fetchedAt?: number };
  const cached = await kvGetShared<{ jobs: Pooled[]; cursor?: number }>(JSEARCH_CACHE_KEY).catch(() => null);
  if (cached && Date.now() - new Date(cached.updatedAt).getTime() < JSEARCH_DAY_MS && cached.value.jobs?.length) {
    return {
      jobs: cached.value.jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs: Date.now() - start,
        jobsReturned: cached.value.jobs.length,
        lastSyncedAt: cached.updatedAt,
        note: 'Cached for 24 hours to stay within the plan limit',
      },
    };
  }

  const openWeb = apiHost.includes('openwebninja.com');
  const headers: Record<string, string> = openWeb
    ? { 'x-api-key': apiKey }
    : { 'X-RapidAPI-Key': apiKey, 'X-RapidAPI-Host': apiHost };
  let rateLimited = false;
  let lastError = '';
  const cursor = (cached?.value.cursor ?? 0) % JSEARCH_SEARCHES.length;
  const todays = Array.from({ length: Math.min(JSEARCH_PER_DAY, JSEARCH_SEARCHES.length) }, (_, i) => JSEARCH_SEARCHES[(cursor + i) % JSEARCH_SEARCHES.length]);
  const settled = await Promise.allSettled(
    todays.map(async (s) => {
      const params = new URLSearchParams({ query: s.query, page: '1', num_pages: '1', country: s.country, language: 'en', date_posted: 'month' });
      if (s.types) params.set('employment_types', s.types);
      const endpoint = openWeb ? `https://${apiHost}/v1/search?${params}` : `https://${apiHost}/search-v2?${params}`;
      const res = await fetchWithTimeout(endpoint, { timeoutMs: 12000, headers }, fetchImpl);
      if (res.status === 429) rateLimited = true;
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        return [];
      }
      const payload = await res.json();
      const list = Array.isArray(payload?.data) ? payload.data : payload?.data?.jobs;
      return (Array.isArray(list) ? list : []) as Record<string, unknown>[];
    })
  );
  const now = Date.now();
  const seen = new Set<string>();
  const fresh: Pooled[] = settled
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .map((item, idx) => mapJSearchItem(item, idx))
    .filter((j) => {
      if (!j.title || !j.company || seen.has(j.id)) return false;
      seen.add(j.id);
      return !isJobExpiredOrMalformed(j);
    })
    .map((j) => ({ ...j, fetchedAt: now }));
  // Keep earlier days' results for two weeks, unless the listing has expired.
  const kept = (cached?.value.jobs ?? []).filter(
    (j) => !seen.has(j.id) && now - (j.fetchedAt ?? 0) < JSEARCH_KEEP_MS && !isJobExpiredOrMalformed(j)
  );
  const jobs = [...fresh, ...kept];

  if (fresh.length || !rateLimited) kvSetShared(JSEARCH_CACHE_KEY, { jobs, cursor: cursor + todays.length });
  return {
    jobs,
    health: {
      ...baseHealth,
      status: jobs.length ? 'ok' : rateLimited ? 'rate_limited' : 'degraded',
      latencyMs: Date.now() - start,
      jobsReturned: jobs.length,
      lastSyncedAt: jobs.length ? new Date().toISOString() : null,
      note: jobs.length
        ? undefined
        : rateLimited
          ? 'JSearch monthly limit reached (HTTP 429)'
          : `JSearch returned no jobs${lastError ? ` (${lastError})` : ''}`,
    },
  };
}

/**
 * 7. Adzuna Official API Adapter
 * Supports UK (gb), US (us), EU (de, fr, nl), AU (au), IN (in), SG (sg).
 * Note: Adzuna does NOT natively support UAE/GCC country codes in its API taxonomy.
 * Requires server-side ADZUNA_APP_ID and ADZUNA_APP_KEY.
 */
const ADZUNA_FIELDS = ['marketing', 'finance', 'accountant', 'IT support', 'software developer', 'machine learning', 'AI engineer', 'cyber security'];

export async function fetchAdzunaJobs(
  query: string,
  countryCode = 'in',
  fetchImpl: typeof fetch = fetch
): Promise<AdapterResult> {
  const appId = process.env.ADZUNA_APP_ID || '';
  const appKey = process.env.ADZUNA_APP_KEY || '';
  const start = Date.now();

  const supportedCountries = ['gb', 'us', 'au', 'ca', 'de', 'fr', 'in', 'nl', 'sg', 'za'];
  const normalizedCountry = supportedCountries.includes(countryCode.toLowerCase())
    ? countryCode.toLowerCase()
    : 'in';

  const baseHealth: ProviderHealthDetail = {
    id: 'adzuna',
    name: 'Adzuna Official Job Search API',
    status: appId && appKey ? 'degraded' : 'unconfigured',
    latencyMs: null,
    jobsReturned: 0,
    lastSyncedAt: null,
    requiresCredentials: true,
    configured: Boolean(appId && appKey),
    gccCoverage: 'Non-GCC Markets Only',
    note:
      appId && appKey
        ? 'Adzuna covers UK/US/EU/SG/IN (does not natively index UAE/GCC).'
        : 'Set ADZUNA_APP_ID and ADZUNA_APP_KEY to enable Adzuna global feeds (UK/US/EU/SG/IN).',
  };

  if (!appId || !appKey) {
    return { jobs: [], health: baseHealth };
  }

  // Internships in every field across India: ADZUNA_PAGES pages of 50, shared
  // for 24 hours (the free plan allows 250 requests a day).
  const cached = await kvGetShared<{ jobs: NormalizedJobRecord[] }>('shared:adzuna-v2').catch(() => null);
  if (cached && Date.now() - new Date(cached.updatedAt).getTime() < 20 * 60 * 60 * 1000 && cached.value.jobs?.length) {
    return {
      jobs: cached.value.jobs,
      health: { ...baseHealth, status: 'ok', latencyMs: Date.now() - start, jobsReturned: cached.value.jobs.length, lastSyncedAt: cached.updatedAt, note: 'India internships, refreshed daily' },
    };
  }
  void query;
  const pages = Math.max(1, Math.min(20, Number(process.env.ADZUNA_PAGES) || 10));
  try {
    const fetchPage = async (page: number, what: { what_or?: string; what?: string }) => {
      const params = new URLSearchParams({
        app_id: appId,
        app_key: appKey,
        results_per_page: '50',
        ...what,
        max_days_old: '30',
        sort_by: 'date',
      });
      const res = await fetchWithTimeout(
        `https://api.adzuna.com/v1/api/jobs/${normalizedCountry}/search/${page}?${params.toString()}`,
        { timeoutMs: 12000, headers: { Accept: 'application/json' } },
        fetchImpl
      );
      if (!res.ok) return { status: res.status, results: [] as Record<string, unknown>[] };
      const body = await res.json();
      return { status: 200, results: (Array.isArray(body?.results) ? body.results : []) as Record<string, unknown>[] };
    };
    // Internships first, then full-time roles in the fields students ask for most.
    const tasks: Array<[number, { what_or?: string; what?: string }]> = [
      ...Array.from({ length: pages }, (_, i): [number, { what_or: string }] => [i + 1, { what_or: 'intern internship trainee apprentice' }]),
      ...ADZUNA_FIELDS.flatMap((what) => Array.from({ length: 3 }, (_, i): [number, { what: string }] => [i + 1, { what }])),
    ];
    const pageResults = await Promise.all(tasks.map(([page, what]) => fetchPage(page, what).catch(() => ({ status: 0, results: [] }))));
    const res = { status: pageResults.some((r) => r.status === 200) ? 200 : pageResults[0]?.status ?? 0, ok: pageResults.some((r) => r.status === 200) };
    const latencyMs = Date.now() - start;

    if (res.status === 429) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'rate_limited', latencyMs, note: 'Adzuna daily limit reached (HTTP 429)' },
      };
    }
    if (!res.ok) {
      return {
        jobs: [],
        health: { ...baseHealth, status: 'degraded', latencyMs, note: `Adzuna responded with HTTP ${res.status}` },
      };
    }

    const rawList = pageResults.flatMap((r) => r.results);

    const jobs: NormalizedJobRecord[] = rawList
      .map((item: Record<string, unknown>, idx: number): NormalizedJobRecord => {
        const title = stripHtml(String(item.title || '')).trim();
        const compObj = item.company as { display_name?: string } | undefined;
        const company = stripHtml(String(compObj?.display_name || '')).trim();
        const locObj = item.location as { display_name?: string } | undefined;
        const rawLoc = String(locObj?.display_name || normalizedCountry.toUpperCase());
        const cleanDesc = stripHtml(String(item.description || '')).slice(0, 480);
        const workMode = cleanDesc.toLowerCase().includes('remote') ? 'Remote' : 'Hybrid';
        const locMeta = normalizeLocationAndRegion(rawLoc, title, workMode);
        const redirectUrl = sanitizeExternalUrl(item.redirect_url);
        const parsedDate = parseJobTimestamp(item.created);

        let salaryRange = 'Salary Not Disclosed by Employer';
        if (item.salary_min && item.salary_max) {
          salaryRange = `${Math.round(Number(item.salary_min)).toLocaleString()} – ${Math.round(
            Number(item.salary_max)
          ).toLocaleString()} (${normalizedCountry.toUpperCase()})`;
        }

        const catObj = item.category as { label?: string } | undefined;
        const catTags = catObj?.label ? [catObj.label] : [];

        return {
          id: `adzuna-${item.id || idx}`,
          title,
          company,
          companyLogo: null,
          location: locMeta.location,
          city: locMeta.city,
          country: locMeta.country,
          regionTag: locMeta.regionTag,
          workMode,
          employmentType: inferEmploymentType(title, normalizeEmploymentType(item.contract_time || item.contract_type)),
          salaryRange,
          description: cleanDesc ? `${cleanDesc}...` : `${title} at ${company} via Adzuna.`,
          responsibilities: [],
          skills: extractSkillsFromText(title, cleanDesc, catTags),
          postedAt: formatRelativeDate(item.created),
          postedTimestamp: parsedDate?.getTime(),
          sourceUrl: redirectUrl,
          applicationUrl: redirectUrl,
          source: 'Adzuna',
        };
      })
      .filter((j: NormalizedJobRecord, i: number, all: NormalizedJobRecord[]) => !isJobExpiredOrMalformed(j) && all.findIndex((x) => x.id === j.id) === i);

    if (jobs.length) kvSetShared('shared:adzuna-v2', { jobs });
    return {
      jobs,
      health: {
        ...baseHealth,
        status: 'ok',
        latencyMs,
        jobsReturned: jobs.length,
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      jobs: [],
      health: {
        ...baseHealth,
        status: 'degraded',
        latencyMs: Date.now() - start,
        note: err instanceof Error ? err.message : 'Adzuna request error',
      },
    };
  }
}

/**
 * Partner-Restricted Platforms Metadata (Truthful Disclosure — Never Scraped or Faked)
 */
export function getRestrictedPartnerStatus(): ProviderHealthDetail[] {
  return [
    {
      id: 'linkedin_partner',
      name: 'LinkedIn Talent Solutions',
      status: 'partner_required',
      latencyMs: null,
      jobsReturned: 0,
      lastSyncedAt: null,
      requiresCredentials: true,
      configured: false,
      gccCoverage: 'Partner Restricted',
      note: 'Unavailable: LinkedIn does not provide a public Job Search API (Job Posting API is outbound-only for approved ATS partners).',
    },
    {
      id: 'indeed_partner',
      name: 'Indeed Partner API',
      status: 'partner_required',
      latencyMs: null,
      jobsReturned: 0,
      lastSyncedAt: null,
      requiresCredentials: true,
      configured: false,
      gccCoverage: 'Partner Restricted',
      note: 'Unavailable: Indeed deprecated its public Job Search API; active Job Sync APIs require B2B partner approval.',
    },
    {
      id: 'glassdoor_partner',
      name: 'Glassdoor Enterprise API',
      status: 'partner_required',
      latencyMs: null,
      jobsReturned: 0,
      lastSyncedAt: null,
      requiresCredentials: true,
      configured: false,
      gccCoverage: 'Partner Restricted',
      note: 'Unavailable: Public Glassdoor API is discontinued (HTTP 410); restricted to enterprise contracts.',
    },
    {
      id: 'bayt_partner',
      name: 'Bayt / Talentera Enterprise',
      status: 'partner_required',
      latencyMs: null,
      jobsReturned: 0,
      lastSyncedAt: null,
      requiresCredentials: true,
      configured: false,
      gccCoverage: 'Partner Restricted',
      note: 'Unavailable: Requires Bayt enterprise recruitment / Talentera ATS partner agreement.',
    },
    {
      id: 'naukrigulf_partner',
      name: 'NaukriGulf (Info Edge)',
      status: 'partner_required',
      latencyMs: null,
      jobsReturned: 0,
      lastSyncedAt: null,
      requiresCredentials: true,
      configured: false,
      gccCoverage: 'Partner Restricted',
      note: 'Unavailable: No self-serve public job search API; requires commercial Info Edge recruiter licensing.',
    },
  ];
}

/**
 * Cross-Provider Deduplication
 * Preserves the first seen listing's original sourceUrl, applicationUrl, and source attribution.
 */
export function deduplicateJobs<
  T extends { id: string; title: string; company: string; location: string }
>(jobs: T[]): T[] {
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const unique: T[] = [];

  for (const job of jobs) {
    const normTitle = job.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normCompany = job.company.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normLoc = (job.location || '')
      .toLowerCase()
      .split(',')[0]
      .replace(/[^a-z0-9]/g, '');
    const signature = `${normTitle}::${normCompany}::${normLoc}`;

    if (seenIds.has(job.id) || seenSignatures.has(signature)) {
      continue;
    }
    seenIds.add(job.id);
    seenSignatures.add(signature);
    unique.push(job);
  }

  return unique;
}
