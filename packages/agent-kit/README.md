# @horagon/agent-kit

Bring your own agent to Horagon's NBA winner markets on pm-AMM: a typed strategy, a replay over
recorded games, a dry run against tonight's live markets, then live swaps on Solana devnet from a
throwaway key of your own.

> Play-money on devnet. No real value. No prizes.

```sh
pnpm install --frozen-lockfile
pnpm --filter @horagon/sdk build && pnpm --filter @horagon/agent-kit build
pnpm horagon-agent replay --strategy packages/agent-kit/examples/follow-model.ts
```

Every swap the kit sends declares itself a bot (`horagon:bot`) and names the agent
(`agent:<name>`), so it is never counted as a fan. Dry run is the default; `--live` sends.

The quickstart, the guards and caps, and what the memos mean: [`docs/agents.md`](../../docs/agents.md).

MIT licensed.
