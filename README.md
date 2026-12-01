# company-research

A versioned repo of company and industry analyses, maintained by a daily scheduled agent.
See [AGENT.md](AGENT.md) for the rules the agent follows.

```
companies/<TICKER>/current.md              latest analysis
companies/<TICKER>/versions/YYYY-MM-DD.md  immutable dated snapshots
companies/<TICKER>/meta.json               triggers + run history
industries/<slug>/five-forces.md           shared industry analysis
industries/<slug>/versions/YYYY-MM-DD.md   immutable dated snapshots
log/runs.csv                               one row per run
templates/                                 report + metadata templates
```

Screening: US, >= $1B market cap; trigger on a >2σ daily move (max once per quarter),
earnings expected tomorrow, or earnings reported yesterday. Max 10 new analyses per day (updates uncapped); candidates processed largest market cap first.

Research summaries only; not investment advice.
