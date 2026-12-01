'use client';

import { useT } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlarmClock,
  ArrowRight,
  Bookmark,
  CalendarClock,
  FileText,
  MailCheck,
  Search,
  UserRound,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { CompanyInitial } from '@/components/JobRow';
import { WeeklyGoals } from '@/components/WeeklyGoals';
import { Notice, Skeleton } from '@/components/ui/primitives';
import { useAppData, type LiveApplication } from '@/context/AppDataContext';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { profileStrength } from '@/lib/profile';
import { getReminders, type Reminder } from '@/lib/reminders';
import { APPLICATION_STATUSES, INTERVIEW_OR_BETTER, SENT_STATUSES, normalizeStatus } from '@/lib/status';

const STAGE_COLOR: Record<string, string> = {
  Interested: 'bg-plum-100',
  Preparing: 'bg-plum-200',
  Applied: 'bg-plum',
  Assessment: 'bg-coral/70',
  Interview: 'bg-coral',
  Offer: 'bg-success/80',
  Accepted: 'bg-success',
  Rejected: 'bg-line',
};

type DashJob = ReturnType<typeof useAppData>['jobs'][number];
const isIntern = (j: DashJob) => /intern|trainee|apprentice/i.test(`${j.employmentType} ${j.title}`);
const JOB_FILTERS: Array<{ key: string; label: string; test: (j: DashJob) => boolean }> = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'intern', label: 'Internships', test: isIntern },
  { key: 'uae', label: 'UAE', test: (j) => j.regionTag === 'UAE' },
  { key: 'india', label: 'India', test: (j) => j.regionTag === 'India' },
  { key: 'remote', label: 'Remote', test: (j) => j.workMode === 'Remote' || j.regionTag === 'Remote' },
];
function jobTag(j: DashJob): string | null {
  if (isIntern(j)) return 'Internship';
  if (j.workMode === 'Remote') return 'Remote';
  return null;
}

interface Task {
  key: string;
  title: string;
  detail: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  urgent?: boolean;
}

function sentDate(a: LiveApplication): Date | null {
  const raw = a.appliedOn || a.appliedAt;
  if (!raw) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00`) : new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

const REMINDER_ICON: Record<Reminder['kind'], Task['icon']> = {
  interview: CalendarClock,
  deadline: AlarmClock,
  followup: MailCheck,
};

export default function DashboardPage() {
  const router = useRouter();
  const { profile, jobs, loadingJobs, jobsError, savedJobIds, toggleSavedJob, setSelectedJob, applications, activities } = useAppData();
  const [jobFilter, setJobFilter] = useState('all');

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const strength = profileStrength(profile);

  const stats = useMemo(() => {
    const stage = (a: LiveApplication) => normalizeStatus(a.status);
    const counts = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, applications.filter((a) => stage(a) === s).length]));
    const sent = applications.filter((a) => SENT_STATUSES.includes(stage(a)));
    const interviews = sent.filter((a) => INTERVIEW_OR_BETTER.includes(stage(a))).length;
    // Applications sent per week, last 6 weeks (oldest first) for the trend line.
    const weeks = Array.from({ length: 6 }, (_, i) => {
      const end = new Date();
      end.setDate(end.getDate() - (5 - i) * 7);
      const start = new Date(end);
      start.setDate(start.getDate() - 7);
      return sent.filter((a) => {
        const d = sentDate(a);
        return d && d > start && d <= end;
      }).length;
    });
    return {
      counts,
      sent: sent.length,
      interviews,
      rate: sent.length ? Math.round((interviews / sent.length) * 100) : null,
      weeks,
    };
  }, [applications]);

  const reminders = useMemo(() => getReminders(applications), [applications]);

  const tasks: Task[] = useMemo(() => {
    const list: Task[] = reminders.slice(0, 4).map((r) => ({
      key: `${r.appId}-${r.kind}`,
      title: r.title,
      detail: r.detail,
      href: r.kind === 'interview' ? '/interview' : `/applications/${r.appId}`,
      icon: REMINDER_ICON[r.kind],
      urgent: r.days <= 1,
    }));
    if (!profile.resumeFileName) {
      list.push({ key: 'cv', title: 'Upload your CV to fill in your profile', detail: '', href: '/profile', icon: FileText });
    }
    if (strength.next) {
      list.push({
        key: 'profile',
        title: /^at least/i.test(strength.next.label) ? `Add ${strength.next.label.toLowerCase()}` : `Add your ${strength.next.label.toLowerCase()}`,
        detail: `Profile ${strength.score}% complete`,
        href: `/profile#${strength.next.anchor}`,
        icon: UserRound,
      });
    }
    const savedNotApplied = savedJobIds.filter((id) => !applications.some((a) => a.jobId === id)).length;
    if (savedNotApplied > 0) {
      list.push({
        key: 'saved',
        title: `Review ${savedNotApplied} saved role${savedNotApplied === 1 ? '' : 's'}`,
        detail: 'Check your fit and apply while they are open',
        href: '/jobs?view=saved',
        icon: Bookmark,
      });
    }
    if (stats.sent === 0 && applications.length === 0) {
      list.push({ key: 'first', title: 'Find your first roles', detail: 'Browse live jobs that match your skills', href: '/jobs', icon: Search });
    }
    return list.slice(0, 5);
  }, [reminders, strength, savedJobIds, applications, stats.sent, profile.resumeFileName]);

  const next = tasks[0];
  const totalTracked = applications.length;
  const hasActivity = totalTracked > 0;

  const filteredJobs = useMemo(() => {
    const f = JOB_FILTERS.find((x) => x.key === jobFilter) ?? JOB_FILTERS[0];
    return jobs.filter(f.test).slice(0, 8);
  }, [jobs, jobFilter]);

  return (
    <AppShell>
      {/* Hero: greeting, the one next step, profile ring */}
      <section className="relative mb-6 overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#2A1728_0%,#3E1F38_55%,#4A2A46_100%)] p-6 text-[#F8F5F0] shadow-raised sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-[#E05347]/25 blur-3xl" />
        <div className="relative grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
          <div className="min-w-0">
            <p className="text-sm text-[#EDE2EB]">{today}</p>
            <h1 className="mt-1 font-serif text-3xl sm:text-4xl">
              {greeting}
              {profile.firstName ? `, ${profile.firstName}` : ''}
            </h1>
            <p className="mt-1 text-sm text-[#D9C4D5]">
              {profile.targetRole
                ? `Looking for ${profile.targetRole}${profile.location ? ` in ${profile.location}` : ''}`
                : 'Set your target role and Jobora tailors everything to it.'}
            </p>
            {next && (
              <Link
                href={next.href}
                className="group mt-5 inline-flex max-w-full items-center gap-3 rounded-xl bg-[#F8F5F0]/10 px-4 py-3 ring-1 ring-[#F8F5F0]/15 transition-colors hover:bg-[#F8F5F0]/15"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E05347] text-white">
                  <next.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-[#F6C6C5]">
                    {next.urgent ? 'Due now' : 'Next step'}
                  </span>
                  <span className="block truncate font-medium">{next.title}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            )}
          </div>
          <Link href="/profile" className="flex items-center gap-4 md:flex-col md:gap-2" aria-label={`Profile ${strength.score}% complete`}>
            <ProgressRing value={strength.score} />
            <span className="text-sm text-[#EDE2EB] md:text-center">Profile strength</span>
          </Link>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:items-start">
        {/* Matched jobs: the main reason a student opens the dashboard */}
        <section className="min-w-0 rounded-2xl border border-line bg-paper p-5 shadow-card sm:p-6" aria-label="Jobs for you">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl text-plum">{profile.skills.length ? 'Matched for you' : 'Latest roles'}</h2>
              <p className="text-xs text-ink-subtle">{jobs.length.toLocaleString()} live roles</p>
            </div>
            <Link href="/jobs" className="text-sm font-semibold text-plum underline-offset-4 hover:underline">
              All jobs
            </Link>
          </div>
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter roles">
            {JOB_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setJobFilter(f.key)}
                aria-pressed={jobFilter === f.key}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                  jobFilter === f.key ? 'border-plum bg-plum text-paper' : 'border-line text-ink-muted hover:border-plum-200 hover:text-plum'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="mt-3">
            {jobsError ? (
              <Notice tone="error">{jobsError}</Notice>
            ) : loadingJobs && jobs.length === 0 ? (
              <div className="space-y-3">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : filteredJobs.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No roles in this filter right now. Try another one.</p>
            ) : (
              <ul className="-mx-2 divide-y divide-line">
                {filteredJobs.map((job) => {
                  const saved = savedJobIds.includes(job.id);
                  const tag = jobTag(job);
                  return (
                    <li key={job.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedJob(job);
                          router.push(`/jobs?selected=${encodeURIComponent(job.id)}`);
                        }}
                        className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-sand/60"
                      >
                        <CompanyInitial name={job.company} className="h-10 w-10 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink group-hover:text-plum">{job.title}</span>
                          <span className="block truncate text-xs text-ink-subtle">
                            {job.company} · {job.location}
                          </span>
                        </span>
                        {tag && (
                          <span className="hidden shrink-0 rounded-full bg-plum-50 px-2 py-0.5 text-[11px] font-semibold text-plum sm:inline">{tag}</span>
                        )}
                        {job.matchedSkills?.length ? (
                          <span className="shrink-0 rounded-full bg-success-100 px-2 py-0.5 text-[11px] font-semibold text-success-700">
                            {job.matchedSkills.length}/{job.skills.length} skills
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSavedJob(job.id)}
                        aria-pressed={saved}
                        aria-label={saved ? `Unsave ${job.title}` : `Save ${job.title}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-subtle hover:bg-sand hover:text-plum"
                      >
                        <Bookmark className={cn('h-4 w-4', saved && 'fill-current text-plum')} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Progress: goals, pipeline and recent activity in one card */}
        <div className="space-y-6">
          <Panel title="Your progress" action={hasActivity ? { href: '/applications', label: 'Open board' } : undefined}>
            {hasActivity && (
              <div className="mb-5 grid grid-cols-3 gap-3 text-center">
                <Stat label="Sent" value={stats.sent} />
                <Stat label="Interviews" value={stats.interviews} />
                <Stat label="Rate" value={stats.rate === null ? '—' : `${stats.rate}%`} />
              </div>
            )}
            <WeeklyGoals applications={applications} />
            {hasActivity && (
              <div className="mt-5">
                <div
                  className="flex h-2.5 overflow-hidden rounded-full bg-sand"
                  role="img"
                  aria-label={APPLICATION_STATUSES.map((s) => `${s} ${stats.counts[s]}`).join(', ')}
                >
                  {APPLICATION_STATUSES.filter((s) => stats.counts[s]).map((s) => (
                    <div key={s} className={cn('h-full', STAGE_COLOR[s])} style={{ width: `${(stats.counts[s] / totalTracked) * 100}%` }} />
                  ))}
                </div>
                <p className="mt-2 text-xs text-ink-subtle">
                  {APPLICATION_STATUSES.filter((s) => stats.counts[s])
                    .map((s) => `${stats.counts[s]} ${s.toLowerCase()}`)
                    .join(' · ')}
                </p>
              </div>
            )}
            {activities.length > 0 && (
              <div className="mt-5 border-t border-line pt-4">
                <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-ink-subtle">Recent</p>
                <ol className="space-y-3">
                  {activities.slice(0, 3).map((a) => (
                    <li key={a.id} className="flex gap-3">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-coral" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink">{a.title}</span>
                        <span className="block text-xs text-ink-subtle">{[a.subtitle, timeAgo(a.timestamp)].filter(Boolean).join(' · ')}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Panel>

          {tasks.length > 1 && (
            <Panel title="Also to do">
              <ul className="-my-2 divide-y divide-line">
                {tasks.slice(1, 4).map((t) => (
                  <li key={t.key}>
                    <Link href={t.href} className="group flex items-center gap-3 py-2.5">
                      <t.icon className={cn('h-4 w-4 shrink-0', t.urgent ? 'text-coral' : 'text-ink-subtle')} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-sm text-ink group-hover:text-plum">{t.title}</span>
                      <ArrowRight className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </AppShell>
  );
}

function Panel({ title, action, children }: { title: string; action?: { href: string; label: string }; children: React.ReactNode }) {
  const t = useT();
  return (
    <section className="rounded-2xl border border-line bg-paper p-5 shadow-card sm:p-6" aria-label={title}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-serif text-xl text-plum">{t(title)}</h2>
        {action && (
          <Link href={action.href} className="text-sm font-semibold text-plum underline-offset-4 hover:underline">
            {t(action.label)}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-xl bg-sand/60 px-2 py-3">
      <p className="font-serif text-2xl tabular-nums text-plum">{value}</p>
      <p className="text-xs text-ink-subtle">{label}</p>
    </div>
  );
}

function ProgressRing({ value }: { value: number }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative flex h-20 w-20 shrink-0 items-center justify-center">
      <svg width="80" height="80" viewBox="0 0 80 80" className="-rotate-90" aria-hidden="true">
        <circle cx="40" cy="40" r={r} fill="none" stroke="rgba(248,245,240,0.15)" strokeWidth="7" />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="#E05347"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
          className="transition-[stroke-dashoffset] duration-700"
        />
      </svg>
      <span className="absolute font-serif text-xl tabular-nums">{value}%</span>
    </span>
  );
}
