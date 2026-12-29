# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root: the project's domain glossary. If there is a **`GLOSSARY-MAP.md`** instead, it points at one `GLOSSARY.md` per context: read each one relevant to the topic.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. With several contexts, also check the `docs/adr/` next to the context's `GLOSSARY.md`.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The producer skill (`/domain-modeling`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single context (most repos):

```
/
├── GLOSSARY.md
└── docs/adr/
    ├── 0001-some-decision.md
    └── 0002-another-decision.md
```

Several contexts:

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                 ← system-wide decisions
└── <path>/<context>/
    ├── GLOSSARY.md
    └── docs/adr/             ← context-specific decisions
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal — either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (some decision) — but worth reopening because…_
