# Arsenal

External tools the office agents can use. One section per tool: link, category, which agent uses it, and how it is used.

Security and pentest tools are only used on targets we own or have written authorisation to test.

| Tool | Category | Agent |
|---|---|---|
| [Argus](#argus) | Web app testing / pentest agent | Elliot |

---

## Argus

- **Link:** https://github.com/rootfaiyaz/argus
- **Category:** Web app testing / pentest agent (local LLM)
- **Agent:** Elliot (Pen Tester)
- **Requirements:** Python 3.11+, llama.cpp (`llama-server`), a GGUF model from Hugging Face. Remote backends (OpenAI-compatible, Anthropic, Ollama, OpenRouter) are optional.

**What it is.** A terminal coding and pentest agent that runs locally on llama.cpp, with no API keys or telemetry by default. It is tuned for small quantized models with short context. It has two profiles: `coding` and `pentest`. The pentest profile ships with `web-recon` and `access-control-testing` skills. It keeps a coverage checklist and findings that survive context compaction, and `/report` exports them sorted by severity. Browsing goes through the external ego-browser skill.

**Install**

```bash
git clone https://github.com/rootfaiyaz/argus
cd argus
./install.sh              # add --with-model to also download the model
```

**How Elliot uses it** (skill `web-app-pentest`)

```bash
argus-serve ~/models/<model>.gguf      # start the local model server
argus --profile pentest                # start a security-testing session
argus -c                               # continue the latest session
argus -p "fix the failing test"        # one-shot run (coding profile)
```

1. Start `argus-serve` with the local model.
2. Run `argus --profile pentest` and point it at the target web app: recon first, then access-control testing.
3. Let it track coverage and findings through the session.
4. Run `/report` to export the severity-sorted findings, then hand them to the team.

**Notes:** No license is listed in the repo, so check it before bundling or redistributing.
