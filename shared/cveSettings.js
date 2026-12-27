// Bulma's query settings: the source catalogue, defaults and validation. Pure;
// shared by the server (which enforces it) and the Admin panel (which edits it).
// Source ids must exist in server/cve/scanner.py (a test compares them).

export const CVE_SOURCES = Object.freeze([
  { id: 'nvd', name: 'NVD', site: 'https://nvd.nist.gov/vuln/data-feeds', about: 'US national database: everything published or changed in the last 8 days, with scores' },
  { id: 'kev', name: 'CISA KEV', site: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog', about: 'Vulnerabilities confirmed to be exploited right now' },
  { id: 'epss', name: 'EPSS', site: 'https://www.first.org/epss/', about: 'Daily estimate of how likely each CVE is to be exploited (adds a score, no CVEs of its own)' },
  { id: 'npm', name: 'GitHub Advisory (npm)', site: 'https://github.com/advisories?query=ecosystem%3Anpm', about: 'High and critical npm package advisories: Vite, Express, Next.js…' },
  { id: 'nodejs', name: 'Node.js', site: 'https://nodejs.org/en/blog/vulnerability', about: 'Node.js security releases' },
  { id: 'postgresql', name: 'PostgreSQL', site: 'https://www.postgresql.org/support/security/', about: 'PostgreSQL security page' },
  { id: 'cvefeed', name: 'CVEFeed', site: 'https://cvefeed.io', about: 'Newest high and critical CVEs, often minutes old' },
  { id: 'zdi', name: 'Zero Day Initiative', site: 'https://www.zerodayinitiative.com/advisories/published/', about: 'Researcher-reported vulnerabilities' },
  { id: 'ubuntu', name: 'Ubuntu', site: 'https://ubuntu.com/security/notices', about: 'Ubuntu security notices' },
  { id: 'debian', name: 'Debian', site: 'https://www.debian.org/security/', about: 'Debian security advisories' },
]);

export const CVE_INTERVALS = Object.freeze([
  [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour'], [180, 'Every 3 hours'],
  [360, 'Every 6 hours'], [720, 'Every 12 hours'], [1440, 'Once a day'],
]);

export const defaultCveSettings = () => ({
  enabled: true,
  intervalMinutes: 60,
  minCvss: 7,
  minEpss: 0.1,
  lookbackDays: 14,
  maxResults: 25,
  includeTrending: true,
  onlyLikelyExploited: false,
  sources: Object.fromEntries(CVE_SOURCES.map((s) => [s.id, true])),
  customFeeds: [],
  topics: [
    { name: 'Node.js', enabled: true, keywords: ['node.js', 'nodejs', 'npm', 'undici', 'express.js', 'fastify'] },
    { name: 'Vite & frontend', enabled: true, keywords: ['vite', 'vitest', 'vitejs', 'npm rollup', 'esbuild', 'webpack', 'next.js', 'react server components'] },
    { name: 'SQL', enabled: true, keywords: ['postgresql', 'mysql', 'mariadb', 'sqlite', 'sql server', 'mssql'] },
    { name: 'Web servers', enabled: true, keywords: ['nginx', 'apache http server', 'apache tomcat', 'haproxy', 'php', 'caddy', 'traefik'] },
    { name: 'Linux', enabled: true, keywords: ['linux kernel', 'linux', 'ubuntu', 'debian', 'openssh', 'openssl', 'sudo', 'systemd', 'glibc', 'docker', 'containerd', 'runc'] },
  ],
});

const LIMITS = {
  minCvss: [0, 10], minEpss: [0, 1], lookbackDays: [1, 90], maxResults: [5, 100],
};
const LIMIT_TEXT = {
  minCvss: 'the lowest CVSS score must be between 0 and 10',
  minEpss: 'the exploit chance must be between 0 and 100%',
  lookbackDays: 'look back must be between 1 and 90 days',
  maxResults: 'results per check must be between 5 and 100',
};
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const cleanName = (v) => (typeof v === 'string' ? v.trim().slice(0, 60) : '');

/**
 * Full check of a settings object (missing fields get their default).
 * @returns {{ settings: object|null, errors: string[] }}
 */
export function validateCveSettings(raw) {
  if (!isObject(raw)) return { settings: null, errors: ['settings must be an object'] };
  const base = defaultCveSettings();
  const errors = [];
  const out = { ...base };

  for (const key of ['enabled', 'includeTrending', 'onlyLikelyExploited']) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'boolean') errors.push(`"${key}" must be on or off`);
    else out[key] = raw[key];
  }
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'number' || !(raw[key] >= min && raw[key] <= max)) errors.push(LIMIT_TEXT[key]);
    else out[key] = key === 'lookbackDays' || key === 'maxResults' ? Math.round(raw[key]) : raw[key];
  }
  if (raw.intervalMinutes !== undefined) {
    if (!CVE_INTERVALS.some(([m]) => m === raw.intervalMinutes)) errors.push('"intervalMinutes" is not one of the offered frequencies');
    else out.intervalMinutes = raw.intervalMinutes;
  }
  if (raw.sources !== undefined) {
    if (!isObject(raw.sources)) errors.push('"sources" must be an object');
    else for (const { id } of CVE_SOURCES) if (typeof raw.sources[id] === 'boolean') out.sources[id] = raw.sources[id];
  }
  if (raw.customFeeds !== undefined) {
    if (!Array.isArray(raw.customFeeds) || raw.customFeeds.length > 20) errors.push('"customFeeds" must be a list of at most 20 feeds');
    else {
      out.customFeeds = raw.customFeeds.map((f) => {
        let url = null;
        try { url = new URL(String(f?.url ?? '').trim()); } catch { /* reported below */ }
        if (url?.protocol !== 'https:' || url.username || url.password) {
          errors.push(`feed address must start with https:// (${String(f?.url ?? '').slice(0, 80) || 'empty'})`);
          return null;
        }
        return { name: cleanName(f.name) || url.hostname, url: url.href, enabled: f.enabled !== false };
      });
      const urls = out.customFeeds.filter(Boolean).map((f) => f.url);
      if (new Set(urls).size !== urls.length) errors.push('the same feed is listed twice');
    }
  }
  if (raw.topics !== undefined) {
    if (!Array.isArray(raw.topics) || raw.topics.length > 30) errors.push('"topics" must be a list of at most 30 topics');
    else {
      out.topics = raw.topics.map((t) => {
        const name = cleanName(t?.name);
        const keywords = [...new Set((Array.isArray(t?.keywords) ? t.keywords : [])
          .map((k) => String(k).trim().toLowerCase().slice(0, 60)).filter(Boolean))].slice(0, 40);
        if (!name) errors.push('every topic needs a name');
        else if (!keywords.length) errors.push(`topic "${name}" needs at least one keyword`);
        return { name, keywords, enabled: t?.enabled !== false };
      });
    }
  }
  const anySource = CVE_SOURCES.some((s) => s.id !== 'epss' && out.sources[s.id]) || out.customFeeds.some((f) => f?.enabled);
  if (!anySource) errors.push('turn on at least one source that lists CVEs');
  return errors.length ? { settings: null, errors } : { settings: out, errors };
}
