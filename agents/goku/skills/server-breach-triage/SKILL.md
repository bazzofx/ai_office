---
name: server-breach-triage
description: Triage any security alert or suspected incident (what happened, scope, severity, containment), and investigate a Linux server or its Docker containers for compromise and suspicious activity — crypto miners, reverse shells, web-app RCE, unexplained CPU, unknown SSH keys, persistence. Use when given an alert, suspicious log entries, an IOC or a "we think we've been hacked" report; when the user asks to check, audit, triage or investigate a server/VPS/container for a breach, hacking, malware or "suspicious activity"; when something looks off (high CPU, odd process, strange outbound connections); or routinely before trusting an existing server. Runs a read-only triage sweep (scripts/server-check.sh), interprets the findings, and guides evidence-preserving incident response. Read-only by default; never attacks or retaliates.
---

# Incident and server breach triage

Two parts: a short triage for any alert or incident, and a read-only method for answering "is this Linux server compromised?" and investigating it if so. The server method was built from a real incident where a crypto miner had run for 23 days and two reverse shells were live, none of it visible to `w`, `who`, `last` or a port scan.

**Core principle:** you don't need to recognise malware. Learn what *normal* looks like on the server, and investigate anything that doesn't fit. A clean result never *proves* safety — good malware hides from tools on the same host — but routine checks catch the common attacks, and most attacks are common.

## Safety rules (always)

- **Read-only by default.** Every triage command here only reads. Do not change the server during investigation unless the user has approved a specific containment step.
- **Record before you stop anything.** Processes, connections and in-memory binaries vanish the moment a container or process stops. Capture them first (see Incident response).
- **Never attack or scan the source addresses.** It is illegal (e.g. UK Computer Misuse Act) even against a machine that attacked the user, and the addresses are almost always relays or other victims. Report to the host's abuse team instead.
- **Never run a suspicious binary.** Fingerprint it (`sha256sum`, `strings`) and look it up; don't execute it.
- **Treat secrets as burned.** If an app was compromised, assume every key/token it could read is stolen.

## Start here: triage the alert or incident

For every alert or report, work through these in order and write down each answer. If a Linux
server or container may be involved, use the sweep and the investigation below to answer 2 to 4.
For a routine server check with no alert, go straight to the sweep.

1. **What triggered it?** The alert, log line or report, quoted exactly, with time and source.
2. **Is it real?** Look for a benign explanation first (scheduled job, known admin,
   test). State the evidence either way.
3. **Scope.** Which hosts, accounts, data or services are involved? What else
   might be affected?
4. **Severity.** critical / high / medium / low, with one line on impact and likelihood.
5. **Preserve evidence.** List what must be kept (logs, images, timestamps) before anything changes.
6. **Contain now.** Up to three immediate actions (disable account, block IP,
   isolate host). Recommend them; don't carry them out without the user's approval.

If the breach is confirmed, continue with Incident response. Finish with the `write-report`
skill if a report was asked for.

## How to run the triage sweep

`scripts/server-check.sh` runs the whole fast sweep (CPU, hidden process origins, container file changes, outbound shells, dev servers, persistence, logins, web-log attacks, disk) in about 40 seconds and changes nothing.

Run it **on the server as root**. It needs no arguments.

- Remote, from a Windows/PowerShell machine (strips CR so bash is happy):
  ```powershell
  Get-Content -Raw scripts/server-check.sh | ssh -i <key> <user>@<host> "tr -d '\r' | bash"
  ```
- Remote, from a Unix machine:
  ```bash
  ssh <user>@<host> 'bash -s' < scripts/server-check.sh
  ```
- On the server directly: copy it over and `bash server-check.sh`.

Read every line of the script before running it elsewhere — the user should be able to see it only reads.

### Reading the output

- `[!!]` — act now. A strong indicator (busy unknown process, memfd/tmp binary, outbound shell, malware files, SSH passwords on).
- `[??]` — check you recognise it (an outbound connection, a dev server, a new startup file, an unfamiliar SSH key). Benign things land here too — a VPN makes the user's own logins look foreign.
- `[ok]` — nothing matched. Not proof of safety.

If the script can't run (no Docker, minimal shell, odd distro), fall back to the manual commands below.

## The investigation, by hand

Run as root. Full detail, with real red-flag examples, is in `reference/investigating-breach.md` — read it when you need depth or the script won't run.

### 1. What is using the CPU?
```bash
uptime; ps axo pcpu,etime,pid,user,args --sort=-pcpu | head
```
Worry if: an unrecognised process is busy for hours/days; load stays near core count while idle; a cut-off or kernel-lookalike name (`redis-se`, `kworkerd`, `kdevtmpfsi`, `kinsing`); a service that shouldn't exist here is the busiest thing.

### 2. What is that program really?
```bash
ls -l /proc/PID/exe; cat /proc/PID/cgroup; tr '\0' ' ' </proc/PID/cmdline; echo
```
Worry if: the exe path contains `memfd:`, `/tmp`, `/var/tmp`, `/dev/shm`, or a hidden dir. Note: `(deleted)` on a normal `/usr/bin/...` path is usually just a package update — it's the *location* that matters.
Identify it safely: `cat /proc/PID/exe > /root/incident/suspect.bin; sha256sum` it, `strings -n6 | grep -aiE 'xmrig|monero|stratum|cryptonight'`, and check the hash on VirusTotal. Never execute it.

### 3. What changed inside each container?
```bash
for c in $(docker ps -a --format '{{.Names}}'); do echo "== $c"; docker diff "$c" | grep '^A'; done
```
Worry if: hidden files in `/tmp`, `/var/tmp`, `/var/lib`, `/dev/shm`; anything new in `/etc` (`ld.so.preload`, `rc.local`, `cron.d`, `systemd/system`) or `/usr/lib`, `/usr/bin`. Use `-a` so stopped containers are checked too.

### 4. Who is it talking to? (clearest sign)
```bash
nsenter -t $(docker inspect -f '{{.State.Pid}}' CONTAINER) -n ss -tnp
```
Worry if: a `sh`/`bash`/`nc`/`socat`/`python` or `tor` process holds an outbound connection; traffic on 443/80 that isn't your web server. Outbound-to-443 is why "no new ports opened" does NOT mean clean. Ignore loopback and private ranges.

### 5. What do the logs say?
```bash
docker logs CONTAINER 2>&1 | grep -iE 'child_process|wget|curl|/dev/tcp|spawn|Command failed' | head
zgrep -ahE '__vite|child_process|/etc/passwd|(wget|curl)(%20|\+)|\$\{jndi|/dev/tcp' /var/log/nginx/*access* | tail
```
Worry if: your app's own log contains shell commands you never wrote. Random attack requests are constant noise — what matters is whether one *succeeded* (200/500 response, or a matching command in the app log).

### Deeper (Part 2 of the reference)
- Persistence: `cat /etc/ld.so.preload`; per-user `crontab -l`; `ls /etc/cron.d /etc/systemd/system`; `find /etc /usr/local/bin -mtime -30 -type f`.
- Access: `last -i`; `ssh-keygen -lf /root/.ssh/authorized_keys` (unknown key = anyone can log in); `awk -F: '$3==0' /etc/passwd` (extra root accounts); `sshd -T | grep -E 'passwordauth|permitroot'`.
- Unsafe containers: a public dev server (`vite`, `next dev`, `nodemon`, `--reload`, `tsx server.ts`) is a common entry point.

## Why the obvious checks miss it

`w`/`who`/`last` only show people who **log in**; an app-borne attacker never does. No new port opens — the shell connects **outward** on 443. The site keeps working; the miner hides. So absence in the login tools is not evidence of safety — look at **processes, outbound connections and changed files**.

## Incident response (if a breach is confirmed)

Order matters — stopping first destroys memory-only evidence. Steps that change the server (disconnect, stop, rebuild) each need the user's approval.
1. **Record:** `mkdir -p /root/incident`; save `docker top`, `nsenter ... ss`, `docker diff`, `docker logs | gzip`, and `cat /proc/PID/exe > miner.bin` for each affected container.
2. **Disconnect, don't kill:** `docker network disconnect bridge CONTAINER` — cuts the attacker off, keeps processes alive to examine.
3. **Copy out** the attacker's files (`docker cp`), never run them.
4. **Stop** the container; don't `rm`/`prune` until you're certain you have everything.
5. **Rotate every secret** the app could read, from a clean machine; check each service's usage/billing.
6. **Find the entry point** before restoring anything; patch it.
7. **Rebuild from clean source** — never clean-and-reuse a compromised container; rebuild the host after a host-level breach.
8. **Report, don't retaliate** (abuse team / police); preserve `/root/incident`.
9. **Personal data exposed?** UK GDPR gives **72 hours** from awareness to report to the ICO.

## Practising

Safe drill — start a harmless program from a suspicious location, run the sweep, find it in section 2, then stop it:
```bash
cp /bin/sleep /tmp/drill; /tmp/drill 300 &
rm /tmp/drill   # run when finished
```

## Files in this skill
- `scripts/server-check.sh` — the read-only triage sweep. Legend: `[!!]` act now, `[??]` check, `[ok]` nothing found.
- `reference/investigating-breach.md` — the full runbook: every command with what it does, what to look for, and the red flags, plus the quick-reference card.
