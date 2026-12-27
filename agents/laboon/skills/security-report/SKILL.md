---
name: security-report
description: Write or rework a client report from a request in the office report queue. Use for every "write the report for request R-…" task and for any change to a report you already wrote.
---

# Security report

1. **Read** the request with `read_report_request`. If it has a `previous_draft` and the person
   asked for a change, start from that draft and change only what they asked for.
2. **Write**, in plain, precise English:
   - **Title**: what was tested, not what was found.
   - **Executive summary**: 1-3 short paragraphs for a manager. The outcome first, then the
     most serious risk in business terms, then what to do first. No jargon.
   - **Scope** and **method**: from the request, tidied up. Leave out what it doesn't say.
   - **Findings**: every one in the request, by its `ref`.
     - Description: what the weakness is and why it exists, in the present tense.
     - Impact: what an attacker gains on this system. Match the evidence; no "could potentially".
     - Recommendation: the specific fix, as an instruction. Not "follow best practices".
   - **Sections**: only for work whose result isn't a list of findings.
   - **Limitations**: what was not tested or stays unconfirmed.
   - **Next steps**: in order of priority; an empty list if there are none.
   Severity, status, evidence and steps to reproduce are printed from the request. Don't repeat them.
3. **Check** every statement against the request. Remove what it doesn't support.
4. **Save** with `save_report`. If it is refused, fix what the message names and save again.
5. **Finish** with one or two plain sentences: the report id, how many findings, and anything the
   person should know before sending it.
