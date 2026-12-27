"""Tests for server/cve/scanner.py. No network. Run by `npm test`, or: python tests/scanner_test.py"""
import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server" / "cve"))
import scanner as s  # noqa: E402

NOW = datetime(2026, 12, 27, tzinfo=timezone.utc)
SETTINGS = {
    "minCvss": 7, "minEpss": 0.1, "lookbackDays": 14, "maxResults": 9, "includeTrending": True, "onlyLikelyExploited": False,
    "topics": [{"name": "Node.js", "enabled": True, "keywords": ["node.js", "npm"]}],
}


def item(n, **kw):
    return s.finding(f"CVE-2026-{n}", **{"title": "Node.js bug", "description": "d", "cvss": 8.0, "published": NOW, "url": "https://x.org", **kw})


def pick(findings, query=None, epss=None, **settings):
    items = s.merge([("a", "A", findings)])
    found, below, _ = s.select(items, {**SETTINGS, **settings}, query, NOW, lambda ids: epss or {}, fill=lambda wanted: None)
    return [f["id"][-4:] for f in found], [f["id"][-4:] for f in below]


class Parsing(unittest.TestCase):
    def test_nvd_score_prefers_primary_v3_and_ignores_v2(self):
        def metric(kind, version, score):
            return {"type": kind, "cvssData": {"version": version, "baseScore": score, "vectorString": f"v{version}"}}
        data = {"vulnerabilities": [{"cve": {
            "id": "CVE-2026-1", "vulnStatus": "Analyzed", "published": "2026-12-20T10:00:00.123",
            "descriptions": [{"lang": "es", "value": "no"}, {"lang": "en", "value": "Bug in <b>x</b>"}],
            "metrics": {"cvssMetricV2": [metric("Primary", "2.0", 10)], "cvssMetricV40": [metric("Secondary", "4.0", 9.3)],
                        "cvssMetricV31": [metric("Secondary", "3.1", 9.8), metric("Primary", "3.1", 7.5)]}}},
            {"cve": {"id": "CVE-2026-2", "vulnStatus": "Rejected"}}]}
        out = s.parse_nvd(json.dumps(data))
        self.assertEqual([(f["id"], f["cvss"], f["description"]) for f in out], [("CVE-2026-1", 7.5, "Bug in x")])

    def test_feed_formats(self):
        rss = b"<rss><channel><item><title>CVE-2026-1111 - Bad</title><link>http://a.org/1</link><description>&lt;b&gt;Hi&lt;/b&gt;</description><pubDate>Fri, 25 Dec 2026 10:15:48 +0000</pubDate></item></channel></rss>"
        atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Fix for CVE-2026-2222</title><link href="/p/2"/><updated>2026-12-25T00:00:00Z</updated></entry></feed>'
        one = s.from_feed(s.parse_feed(rss))[0]
        self.assertEqual((one["id"], one["title"], one["url"], one["published"].day), ("CVE-2026-1111", "Bad", "https://a.org/1", 25))
        self.assertEqual(s.from_feed(s.parse_feed(atom), base="https://b.org/feed")[0]["url"], "https://b.org/p/2")

    def test_feed_with_entities_is_refused(self):
        with self.assertRaises(ValueError):
            s.parse_feed(b'<!DOCTYPE x [<!ENTITY a "aa">]><rss/>')

    def test_zdi_score_does_not_swallow_the_full_stop(self):
        import re
        items = [{"title": "ZDI", "text": "a CVSS rating of 8.8. CVE-2026-1234.", "link": "https://z.org", "date": NOW}]
        self.assertEqual(s.from_feed(items, score_re=re.compile(r"CVSS rating of (\d+(?:\.\d+)?)"))[0]["cvss"], 8.8)

    def test_only_public_https(self):
        for url in ("http://example.com/", "file:///etc/passwd", "https://127.0.0.1/", "https://192.168.1.1/", "https://[::1]/", "https://localhost/"):
            with self.assertRaises(ValueError, msg=url):
                s.check_url(url)


class Selecting(unittest.TestCase):
    def test_limit_dates_and_topics(self):
        old = NOW - timedelta(days=60)
        found, _ = pick([item(1001), item(1002, cvss=6.9), item(1003, published=old), item(1004, title="Printer bug"), item(1005, cvss=None)])
        self.assertEqual(found, ["1001"])

    def test_attention_outside_topics(self):
        others = [item(1001, title="Printer", exploited=True), item(1002, title="Router"), item(1003, title="Camera")]
        self.assertEqual(pick(others, epss={"CVE-2026-1002": 0.6})[0], ["1001", "1002"])
        self.assertEqual(pick(others, epss={"CVE-2026-1002": 0.6}, includeTrending=False)[0], [])

    def test_off_topic_gets_at_most_a_third(self):
        many = [item(2000 + i, title="Firewall", cvss=10, exploited=True) for i in range(20)] + [item(1000 + i) for i in range(20)]
        found, _ = pick(many)
        self.assertEqual((len(found), sum(f.startswith("2") for f in found)), (9, 3))

    def test_likely_exploited_ranks_above_a_slightly_higher_score(self):
        found, _ = pick([item(1001, cvss=10, publicExploit=True), item(1002, cvss=9.8)], epss={"CVE-2026-1002": 0.18})
        self.assertEqual(found, ["1002", "1001"])

    def test_only_likely_exploited(self):
        self.assertEqual(pick([item(1001), item(1002, publicExploit=True)], onlyLikelyExploited=True)[0], ["1002"])

    def test_old_cve_newly_exploited_is_news(self):
        self.assertEqual(pick([item(1001, published=NOW - timedelta(days=900), exploitedSince=NOW, exploited=True)])[0], ["1001"])

    def test_query_newest_first_and_below_limit(self):
        found, below = pick([item(1001, published=NOW - timedelta(days=100)), item(1002), item(1003, cvss=5), item(1004, title="nginx")], query="node.js")
        self.assertEqual((found, below), (["1002", "1001"], ["1003"]))

    def test_query_does_not_match_inside_words(self):
        self.assertEqual(pick([item(1001, title="Invite manager"), item(1002, title="Vite dev server")], query="vite")[0], ["1002"])

    def test_bulk_notice_only_confirms(self):
        bulk = [item(1001, bulk=True), item(1002, bulk=True)]
        items = s.merge([("nvd", "NVD", [item(1001)]), ("ubuntu", "Ubuntu", bulk)])
        self.assertEqual(list(items), ["CVE-2026-1001"])
        self.assertEqual([x["id"] for x in items["CVE-2026-1001"]["sources"]], ["nvd", "ubuntu"])


if __name__ == "__main__":
    unittest.main()
