"""Bulma's CVE scanner: reads free public feeds and prints ranked findings.

No API calls and no keys: every source is a file or page its publisher offers for
download (data feeds, RSS, static JSON). Python standard library only.

Usage:  python scanner.py < request.json > result.json
        python scanner.py --sources            list the built-in source ids

Request:  { "settings": {...shared/cveSettings.js...}, "query": "Node.js" | null, "cacheDir": "..." }
Result:   { "findings": [...], "belowLimit": [...], "sources": [{id, name, ok, count, error}], ... }

Everything downloaded is untrusted: it is parsed as data, size-limited, never executed.
"""
import csv
import gzip
import hashlib
import html
import io
import ipaddress
import json
import os
import re
import socket
import ssl
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urljoin, urlparse

USER_AGENT = "Mozilla/5.0 (compatible; cve-board/1.0)"
TIMEOUT = 25
CACHE_SECONDS = 15 * 60
MAX_BYTES = 40 * 1024 * 1024
MAX_UNPACKED = 400 * 1024 * 1024
BULK = 25                  # a notice naming more CVEs than this only confirms other sources
MAX_LOOKUPS = 80           # single CVE records fetched per scan to fill in missing scores
CVE_RE = re.compile(r"\bCVE-\d{4}-\d{4,7}\b", re.I)

NVD_URL = "https://nvd.nist.gov/feeds/json/cve/2.0/nvdcve-2.0-modified.json.gz"
KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
EPSS_URL = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz"
CVE_RECORD = "https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/{year}/{block}xxx/{id}.json"
OSV_BUCKET = "https://osv-vulnerabilities.storage.googleapis.com/npm/"


# ---- download ---------------------------------------------------------------

class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def check_url(url):
    """Only https to public hosts: a custom feed must not reach this machine's network."""
    u = urlparse(url)
    if u.scheme != "https" or not u.hostname:
        raise ValueError("only https:// addresses are allowed")
    for info in socket.getaddrinfo(u.hostname, u.port or 443, type=socket.SOCK_STREAM):
        if not ipaddress.ip_address(info[4][0]).is_global:
            raise ValueError(f"{u.hostname} is not a public address")


def tls_context():
    """Normal certificate checking, minus expired roots in the Windows store: Python
    otherwise prefers an expired copy over the valid one and rejects good sites."""
    if sys.platform != "win32":
        return ssl.create_default_context()
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)  # verifies certificate and host name
    for store in ("ROOT", "CA"):
        for der, encoding, trust in ssl.enum_certificates(store):
            if encoding != "x509_asn" or not (trust is True or ssl.Purpose.SERVER_AUTH.oid in trust):
                continue
            one = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            try:
                one.load_verify_locations(cadata=der)
                info = one.get_ca_certs()
                if info and ssl.cert_time_to_seconds(info[0]["notAfter"]) > time.time():
                    ctx.load_verify_locations(cadata=der)
            except (ssl.SSLError, ValueError):
                continue
    return ctx


OPENER = urllib.request.build_opener(SafeRedirect, urllib.request.HTTPSHandler(context=tls_context()))
CACHE_DIR = None


def fetch(url, max_age=CACHE_SECONDS, first_bytes=None):
    """Download a URL (cached on disk for a while, to be polite to the publishers)."""
    path = None
    if CACHE_DIR:
        key = hashlib.sha256(f"{url}|{first_bytes}".encode()).hexdigest()[:32]
        path = os.path.join(CACHE_DIR, key)
        if os.path.exists(path) and time.time() - os.path.getmtime(path) < max_age:
            with open(path, "rb") as f:
                return f.read()
    check_url(url)
    headers = {"User-Agent": USER_AGENT}
    if first_bytes:
        headers["Range"] = f"bytes=0-{first_bytes - 1}"
    with OPENER.open(urllib.request.Request(url, headers=headers), timeout=TIMEOUT) as res:
        data = res.read(first_bytes or MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("file is larger than expected")
    if path:
        tmp = f"{path}.{os.getpid()}.{time.time_ns()}"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    return data


def unzip(data):
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as f:
        out = f.read(MAX_UNPACKED + 1)
    if len(out) > MAX_UNPACKED:
        raise ValueError("unpacked file is larger than expected")
    return out


def clean_cache():
    """Drop our own expired downloads."""
    if not CACHE_DIR:
        return
    for name in os.listdir(CACHE_DIR):
        path = os.path.join(CACHE_DIR, name)
        if os.path.isfile(path) and time.time() - os.path.getmtime(path) > 2 * 86400:
            os.remove(path)


# ---- small helpers ----------------------------------------------------------

def plain(text, limit=600):
    text = html.unescape(re.sub(r"<[^>]+>", " ", html.unescape(str(text or ""))))
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def parse_date(text):
    text = str(text or "").strip()
    if not text:
        return None
    try:
        d = datetime.fromisoformat(re.sub(r"\.\d+", "", text).replace("Z", "+00:00"))
    except ValueError:
        try:
            d = parsedate_to_datetime(text)
        except (ValueError, TypeError):
            return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def iso(d):
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if d else None


def finding(cve, **fields):
    """What one source knows about one CVE; merged across sources later."""
    return {"id": cve.upper(), "title": "", "description": "", "cvss": None, "vector": None,
            "published": None, "products": [], "exploited": False, "exploitedSince": None,
            "publicExploit": False, "bulk": False, "tags": [], "url": None, "refs": [], **fields}


# ---- sources: each returns a list of finding() --------------------------------

def best_cvss(candidates):
    """[(version, is_primary, score, vector)] -> newest CVSS 3.x first, then 4, never v2."""
    order = {"3.1": 0, "3.0": 1, "4.0": 2}
    usable = [c for c in candidates if c[0] in order and isinstance(c[2], (int, float))]
    if not usable:
        return None, None
    best = min(usable, key=lambda c: (order[c[0]], not c[1], -c[2]))
    return float(best[2]), best[3]


def parse_nvd(data, since=None):
    out = []
    for entry in json.loads(data)["vulnerabilities"]:
        c = entry["cve"]
        if c.get("vulnStatus") == "Rejected":
            continue
        scores, exploitation = [], set()
        for key, metrics in c.get("metrics", {}).items():
            for m in metrics:
                if key.startswith("cvssMetric"):
                    d = m.get("cvssData", {})
                    scores.append((d.get("version"), m.get("type") == "Primary", d.get("baseScore"), d.get("vectorString")))
                elif key.startswith("ssvc"):
                    exploitation |= set(re.findall(r'"exploitation":\s*"(\w+)"', json.dumps(m), re.I))
        score, vector = best_cvss(scores)
        products = set()
        for a in c.get("affected", []):
            for d in a.get("affectedData", []):
                products.add(f"{d.get('vendor', '')} {d.get('product', '')}".strip())
        for conf in c.get("configurations", []):
            for node in conf.get("nodes", []):
                for m in node.get("cpeMatch", []):
                    if m.get("vulnerable"):
                        part = m.get("criteria", "").split(":")
                        if len(part) > 4:
                            products.add(f"{part[3]} {part[4]}".replace("_", " ").replace("\\", ""))
        description = next((d["value"] for d in c.get("descriptions", []) if d.get("lang") == "en"), "")
        low = {e.lower() for e in exploitation}
        out.append(finding(
            c["id"], description=plain(description), cvss=score, vector=vector,
            published=parse_date(c.get("published")), products=sorted(p for p in products if p and p != "n/a n/a")[:8],
            exploited="active" in low,
            publicExploit="poc" in low or any("Exploit" in r.get("tags", []) for r in c.get("references", [])),
            url=f"https://nvd.nist.gov/vuln/detail/{c['id']}"))
    return out


def source_nvd(ctx):
    return parse_nvd(unzip(fetch(NVD_URL)))


def parse_kev(data):
    return [finding(
        v["cveID"], title=plain(v.get("vulnerabilityName"), 160), description=plain(v.get("shortDescription")),
        products=[f"{v.get('vendorProject', '')} {v.get('product', '')}".strip()],
        exploited=True, exploitedSince=parse_date(v.get("dateAdded")),
        url=f"https://www.cisa.gov/known-exploited-vulnerabilities-catalog?search_api_fulltext={v['cveID']}",
    ) for v in json.loads(data)["vulnerabilities"]]


def source_kev(ctx):
    return parse_kev(fetch(KEV_URL))


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def parse_feed(data):
    """RSS, RDF or Atom -> [{title, link, text, date}]"""
    if b"<!ENTITY" in data[:20000]:
        raise ValueError("feed declares XML entities; refused")
    items = []
    for node in ET.fromstring(data).iter():
        if local(node.tag) not in ("item", "entry"):
            continue
        it = {"title": "", "link": "", "text": "", "date": None}
        for child in node:
            name, value = local(child.tag), child.text or ""
            if name == "title":
                it["title"] = plain(value, 200)
            elif name == "link" and child.get("rel", "alternate") == "alternate":
                it["link"] = (value or child.get("href") or "").strip()
            elif name in ("description", "summary", "content", "encoded"):
                it["text"] += " " + value
            elif name in ("pubdate", "date", "published", "updated") and not it["date"]:
                it["date"] = parse_date(value)
        items.append(it)
    return items


def https(url, base=""):
    url = urljoin(base, url)
    return "https://" + url[7:] if url.startswith("http://") else url


def from_feed(items, base="", tags=(), score_re=None, details=0):
    """One finding per CVE named in each feed item; `details`: open that many item pages
    whose feed text names no CVE."""
    bare = [i for i in items if not CVE_RE.search(i["title"] + i["text"])][:details]
    with ThreadPoolExecutor(8) as pool:
        for item, page in zip(bare, pool.map(lambda i: quiet_fetch(i.get("detail") or https(i["link"], base)), bare)):
            item["page"] = page
    out = []
    for i in items:
        text = i["title"] + " " + i["text"]
        ids = {c.upper() for c in CVE_RE.findall(text)}
        from_page = {c.upper() for c in CVE_RE.findall(i.get("page", ""))}
        score = score_re.search(plain(i["text"], 20000)) if score_re else None
        found = ids or from_page
        for cve in sorted(found):
            alone = len(found) == 1
            out.append(finding(
                cve, title="" if not alone else re.sub(rf"^{cve}\s*[-:]\s*", "", i["title"], flags=re.I),
                description=plain(i["text"]) if alone else "",
                cvss=float(score.group(1)) if score and alone else None,
                published=i["date"], tags=list(tags), bulk=len(found) > BULK, url=https(i["link"], base)))
    return out


def quiet_fetch(url):
    try:
        return fetch(url, max_age=86400).decode("utf-8", "replace")
    except Exception:
        return ""


def source_cvefeed(ctx):
    items = parse_feed(fetch("https://cvefeed.io/rssfeed/severity/high.xml"))
    for i in items:  # keep the score, show only the description itself
        text = plain(i["text"], 20000)
        body = re.search(r"Description :\s*(.*?)\s*Severity:\s*([\d.]+)", text)
        i["text"] = f"{body.group(1)} [CVSS {body.group(2)}]" if body else text
        i["date"] = i["date"] or ctx["now"]
    return from_feed(items, score_re=re.compile(r"\[CVSS (\d+(?:\.\d+)?)\]"))


def source_zdi(ctx):
    return from_feed(parse_feed(fetch("https://www.zerodayinitiative.com/rss/published/")),
                     score_re=re.compile(r"CVSS rating of (\d+(?:\.\d+)?)"))


def source_nodejs(ctx):
    items = parse_feed(fetch("https://nodejs.org/en/feed/vulnerability.xml"))[:6]
    return from_feed(items, base="https://nodejs.org", tags=["node.js"], details=6)


def source_ubuntu(ctx):
    return from_feed(parse_feed(fetch("https://ubuntu.com/security/notices/rss.xml")), tags=["ubuntu"], details=10)


def source_debian(ctx):
    items = parse_feed(fetch("https://www.debian.org/security/dsa"))[:12]
    for i in items:
        dsa = re.match(r"DSA-\d+(-\d+)?", i["title"])
        if dsa:
            i["detail"] = f"https://security-tracker.debian.org/tracker/{dsa.group(0)}"
    return from_feed(items, tags=["debian"], details=12)


def parse_postgresql(page):
    out = []
    for row in re.findall(r"<tr>(.*?)</tr>", page, re.S):
        cve = CVE_RE.search(row)
        cells = re.findall(r"<td>(.*?)</td>", row, re.S)
        if not cve or len(cells) < 5:
            continue
        score = re.search(r">\s*(\d+\.\d)\s*</a>", cells[3])
        vector = re.search(r"AV:\w/[\w:/]+", cells[3])
        title = plain(cells[4], 200).replace("more details", "").strip()
        out.append(finding(
            cve.group(0), title=title, description=f"{title}. Fixed in {plain(cells[2], 120)}.",
            cvss=float(score.group(1)) if score else None, vector=vector.group(0) if vector else None,
            products=["PostgreSQL"], tags=["postgresql"],
            url=f"https://www.postgresql.org/support/security/{cve.group(0).upper()}/"))
    return out


def source_postgresql(ctx):
    return parse_postgresql(fetch("https://www.postgresql.org/support/security/").decode("utf-8", "replace"))


def parse_osv(rec):
    label = str(rec.get("database_specific", {}).get("severity", "")).upper()
    if rec.get("withdrawn") or label not in ("HIGH", "CRITICAL"):
        return []
    packages = sorted({a.get("package", {}).get("name", "") for a in rec.get("affected", [])} - {""})
    return [finding(
        cve, title=plain(rec.get("summary"), 200), description=plain(rec.get("details")),
        published=parse_date(rec.get("published")), products=[f"npm {p}" for p in packages[:6]], tags=["npm"],
        url=f"https://github.com/advisories/{rec['id']}",
    ) for cve in rec.get("aliases", []) if CVE_RE.fullmatch(cve)]


def source_npm(ctx):
    """GitHub-reviewed npm advisories, from OSV's public file store (newest changes first)."""
    listing = fetch(OSV_BUCKET + "modified_id.csv", first_bytes=6 * 1024 * 1024).decode("utf-8", "replace")
    since = ctx["now"] - timedelta(days=max(ctx["lookback"], 30))
    ids = []
    for line in listing.splitlines()[:-1]:
        when, _, name = line.partition(",")
        if re.fullmatch(r"GHSA(-[a-z0-9]{4}){3}", name) and (parse_date(when) or since) >= since:
            ids.append(name)
    with ThreadPoolExecutor(16) as pool:
        pages = list(pool.map(lambda i: quiet_fetch(f"{OSV_BUCKET}{i}.json"), ids[:150]))
    if ids and not any(pages):
        raise ValueError("no advisory could be downloaded")
    return [f for page in pages if page for f in parse_osv(json.loads(page))]


SOURCES = {
    "nvd": source_nvd, "kev": source_kev, "cvefeed": source_cvefeed, "npm": source_npm,
    "nodejs": source_nodejs, "postgresql": source_postgresql, "zdi": source_zdi,
    "ubuntu": source_ubuntu, "debian": source_debian,
}
NAMES = {
    "nvd": "NVD", "kev": "CISA KEV", "cvefeed": "CVEFeed", "npm": "GitHub Advisory (npm)",
    "nodejs": "Node.js", "postgresql": "PostgreSQL", "zdi": "Zero Day Initiative",
    "ubuntu": "Ubuntu", "debian": "Debian",
}


# ---- merge, look up, rank ------------------------------------------------------

def merge(results):
    """[(source_id, name, findings)] -> {cve: item}. Earlier sources win for text and score."""
    items = {}
    for sid, name, findings in results:
        for f in findings:
            it = items.setdefault(f["id"], {**finding(f["id"]), "bulk": True, "sources": []})
            it["bulk"] &= f["bulk"]
            for key in ("title", "description", "cvss", "vector", "exploitedSince"):
                if not it[key]:
                    it[key] = f[key]
            if f["published"] and (not it["published"] or f["published"] < it["published"]):
                it["published"] = f["published"]
            it["exploited"] |= f["exploited"]
            it["publicExploit"] |= f["publicExploit"]
            it["products"] += [p for p in f["products"] if p not in it["products"]]
            it["tags"] += [t for t in f["tags"] if t not in it["tags"]]
            if f["url"] and len(it["sources"]) < 8 and all(s["id"] != sid for s in it["sources"]):
                it["sources"].append({"id": sid, "name": name, "url": f["url"]})
    return {cve: it for cve, it in items.items() if not it["bulk"]}


def keyword_pattern(words):
    parts = [re.escape(w.strip().lower()) for w in words if w.strip()]
    return re.compile(rf"(?<![\w.-])(?:{'|'.join(parts)})(?![\w-])", re.I) if parts else None


def match_text(it):
    return " | ".join([it["title"], it["description"], *it["products"], *it["tags"]])


def parse_record(rec, cve):
    """One official CVE record (cvelistV5): the score and exploitation status."""
    boxes = [rec.get("containers", {}).get("cna", {}), *rec.get("containers", {}).get("adp", [])]
    scores, text = [], ""
    for n, box in enumerate(boxes):
        for m in box.get("metrics", []):
            for key, d in m.items():
                if key.startswith("cvssV") and isinstance(d, dict):
                    scores.append((d.get("version"), n == 0, d.get("baseScore"), d.get("vectorString")))
        text += json.dumps(box.get("metrics", []))
    cna = boxes[0]
    score, vector = best_cvss(scores)
    return finding(
        cve, title=plain(cna.get("title"), 200), cvss=score, vector=vector,
        description=plain(next((d.get("value") for d in cna.get("descriptions", []) if str(d.get("lang", "")).startswith("en")), "")),
        published=parse_date(rec.get("cveMetadata", {}).get("datePublished")),
        products=[f"{a.get('vendor', '')} {a.get('product', '')}".strip() for a in cna.get("affected", [])[:6]],
        exploited=bool(re.search(r'"exploitation":\s*"active"', text, re.I)),
        publicExploit=bool(re.search(r'"exploitation":\s*"poc"', text, re.I)))


def look_up(cve):
    _, year, number = cve.split("-")
    try:
        rec = json.loads(fetch(CVE_RECORD.format(year=year, block=number[:-3], id=cve), max_age=6 * 3600))
        return parse_record(rec, cve)
    except Exception:
        return None


def fill_missing(wanted):
    """Get the official record for CVEs a source named without a score."""
    missing = [i for i in wanted if i["cvss"] is None or not i["description"] or not i["published"]][:MAX_LOOKUPS]
    with ThreadPoolExecutor(12) as pool:
        for it, f in zip(missing, pool.map(lambda i: look_up(i["id"]), missing)):
            if not f:
                continue
            for key in ("title", "description", "cvss", "vector"):
                it[key] = it[key] or f[key]
            it["published"] = f["published"] or it["published"]
            it["exploited"] |= f["exploited"]
            it["publicExploit"] |= f["publicExploit"]
            it["products"] += [p for p in f["products"] if p and p not in it["products"]]


def parse_epss(data, wanted):
    scores = {}
    for row in csv.reader(line for line in io.StringIO(data.decode()) if line.startswith("CVE-")):
        if row[0] in wanted:
            scores[row[0]] = float(row[1])
    return scores


def rank(it):
    """Attention score: being exploited beats likely to be exploited beats severity alone."""
    return round((it["cvss"] or 0) * 4 + (45 if it["exploited"] else 0) + (10 if it["publicExploit"] else 0)
                 + 40 * (it["epss"] or 0) + (10 if it["likely"] else 0) + 2 * min(len(it["sources"]), 4) + (35 if it["topics"] else 0), 1)


def title_for(it):
    if it["title"]:
        return it["title"]
    first = re.split(r"(?<=[a-z)\d])\.\s", it["description"])[0]
    return first if len(first) <= 140 else first[:139].rstrip() + "…"


def present(it):
    return {**{k: it[k] for k in ("id", "description", "cvss", "vector", "exploited", "publicExploit",
                                  "epss", "topics", "sources")},
            "title": title_for(it), "products": it["products"][:6], "rank": rank(it),
            "published": iso(it["published"]), "exploitedSince": iso(it["exploitedSince"])}


def select(items, settings, query, now, epss_for=lambda ids: {}, fill=fill_missing):
    """Apply the topics, dates and limits. Returns (findings, below_limit, without_score)."""
    since = now - timedelta(days=settings["lookbackDays"])
    topics = [(t["name"], keyword_pattern(t["keywords"])) for t in settings["topics"] if t["enabled"]]
    topics = [(n, p) for n, p in topics if p]
    wanted_re, literal = None, keyword_pattern([query]) if query else None
    if query:
        words = [query]
        for t in settings["topics"]:  # "Node" also finds nodejs, undici, ...
            if query.strip().lower() in [t["name"].lower(), *[k.lower() for k in t["keywords"]]]:
                words += t["keywords"] if query.strip().lower() == t["name"].lower() else []
        wanted_re = keyword_pattern(words)

    for it in items.values():
        text = match_text(it)
        it["topics"] = [n for n, p in topics if p.search(text)]
        it["asked"] = bool(wanted_re and wanted_re.search(text)) or bool(query and it["id"] == query.strip().upper())
        it["epss"] = None

    def newest(i):
        return max(filter(None, [i["published"], i["exploitedSince"]]), default=datetime(1970, 1, 1, tzinfo=timezone.utc))

    # Some pages (PostgreSQL) list no dates; newest are first, so look those up.
    fill([i for i in items.values() if not i["published"] and not i["exploitedSince"]][:30])
    def query_order(i):  # about the thing itself first ("Node.js" before npm packages), then newest
        return bool(literal and literal.search(" | ".join([i["title"], *i["products"], *i["tags"]]))), newest(i)

    if query:
        pool = [i for i in items.values() if i["asked"]]
        pool.sort(key=query_order, reverse=True)
    else:
        pool = [i for i in items.values() if newest(i) >= since]
        pool.sort(key=lambda i: (i["exploited"], bool(i["topics"]), newest(i)), reverse=True)
    fill(pool)
    if query:
        pool.sort(key=query_order, reverse=True)

    epss = epss_for({i["id"] for i in pool})
    for it in pool:
        it["epss"] = epss.get(it["id"])
        it["likely"] = (it["epss"] or 0) >= settings["minEpss"]

    def attention(i):
        return i["exploited"] or i["likely"]

    if not query:
        pool = [i for i in pool if i["topics"] or (settings["includeTrending"] and attention(i))]
        if settings["onlyLikelyExploited"]:
            pool = [i for i in pool if attention(i) or i["publicExploit"]]
    enough = [i for i in pool if (i["cvss"] or 0) >= settings["minCvss"]]
    below = [i for i in pool if i["cvss"] is not None and i["cvss"] < settings["minCvss"]]
    if query:   # "the latest X": keep the newest, not the all-time worst
        enough = enough[:min(settings["maxResults"], 15)]
    else:
        # Exploited bugs in products outside the topics get at most a third of the board.
        enough.sort(key=lambda i: (rank(i), i["id"]), reverse=True)
        other = [i for i in enough if not i["topics"]][:settings["maxResults"] // 3]
        ours = [i for i in enough if i["topics"]][:settings["maxResults"] - len(other)]
        enough = sorted(ours + other, key=lambda i: (rank(i), i["id"]), reverse=True)
    below.sort(key=newest, reverse=True)
    return ([present(i) for i in enough], [present(i) for i in below[:5]] if query else [],
            sum(1 for i in pool if i["cvss"] is None))


def scan(request):
    global CACHE_DIR
    CACHE_DIR = request.get("cacheDir")
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
        clean_cache()
    settings, query = request["settings"], (request.get("query") or "").strip() or None
    now = datetime.now(timezone.utc)
    ctx = {"now": now, "lookback": settings["lookbackDays"]}

    jobs = [(sid, NAMES[sid], fn) for sid, fn in SOURCES.items() if settings["sources"].get(sid)]
    for feed in settings["customFeeds"]:
        if feed["enabled"]:
            jobs.append((f"feed:{feed['url']}", feed["name"],
                         lambda ctx, url=feed["url"]: from_feed(parse_feed(fetch(url)), base=url, details=8)))

    def run(job):
        sid, name, fn = job
        try:
            found = fn(ctx)
            return (sid, name, found), {"id": sid, "name": name, "ok": True, "count": len({f["id"] for f in found}), "error": None}
        except Exception as err:
            return (sid, name, []), {"id": sid, "name": name, "ok": False, "count": 0, "error": plain(f"{type(err).__name__}: {err}", 160)}

    with ThreadPoolExecutor(max(len(jobs), 1)) as pool:
        done = list(pool.map(run, jobs))
    items = merge([d[0] for d in done])

    status = [d[1] for d in done]

    def epss_for(ids):
        if not settings["sources"].get("epss"):
            return {}
        try:
            scores = parse_epss(unzip(fetch(EPSS_URL, max_age=6 * 3600)), ids)
            status.append({"id": "epss", "name": "EPSS", "ok": True, "count": len(scores), "error": None})
            return scores
        except Exception as err:
            status.append({"id": "epss", "name": "EPSS", "ok": False, "count": 0, "error": plain(err, 160)})
            return {}

    findings, below, unscored = select(items, settings, query, now, epss_for)
    return {"query": query, "scannedAt": iso(now), "checked": len(items), "findings": findings,
            "belowLimit": below, "withoutScore": unscored, "sources": status}


if __name__ == "__main__":
    if "--sources" in sys.argv:
        print(json.dumps([*SOURCES, "epss"]))
    else:
        json.dump(scan(json.loads(sys.stdin.buffer.read())), sys.stdout)
