---
name: security-report
description: Write or rework a client report from a request in the office report queue. Use for every "write the report for request R-…" task and for any change to a report you already wrote.
---

# Security report

1. **Read** the request with `read_report_request`. If it has a `previous_draft` and the person
   asked for a change, start from that draft and change only what they asked for.
2. **Check that it holds together.** Does the evidence show what each finding claims, and does it
   fit the severity and status? If something is contradictory, or missing so that the report would
   be wrong, call `return_report_request` with every question at once and finish without saving.
   Don't return it for style, or for something marked "Not determined".
3. **Write**, in plain, precise English:
   - **Title**: what was tested, not what was found.
   - **Executive summary**: 1-3 short paragraphs for a manager. The outcome first, then the
     most serious risk in business terms, then what to do first. No jargon.
   - **Scope** and **method**: from the request, tidied up. Leave out what it doesn't say.
   - **Findings**: every one in the request, by its `ref`.
     - Description: what the weakness is and why it exists, in the present tense.
     - Impact: what an attacker gains on this system. Match the evidence; no "could potentially".
     - Recommendation: the tester's fix, as an instruction. Not "follow best practices".
     - Where the tester says "Not determined", say that. Don't fill it in.
   - **Sections**: only for work whose result isn't a list of findings.
   - **Limitations**: only what the request's `not_tested` doesn't say: that is printed word for word.
   - **Next steps**: in order of priority; an empty list if there are none.
   Severity, status, evidence and steps to reproduce are printed from the request. Don't repeat them.
4. **Check** every statement against the request. Remove what it doesn't support.
5. **Save** with `save_report`. If it is refused, fix what the message names and save again.
6. **Finish** with one or two plain sentences: the report id, how many findings, and anything the
   person should know before sending it.
