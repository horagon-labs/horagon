# API errors

Every API v1 error is an RFC 9457 problem (`application/problem+json`) with Horagon's `code`, a `detail` and a `hint` that says what to do next ([`problem.ts`](../packages/api/src/problem.ts)). Its `type` is `https://www.horagon.xyz/docs/errors#<code>`, which opens that code's row on [horagon.xyz/docs](https://www.horagon.xyz/docs) ([`next.config.ts`](../apps/web/next.config.ts)).

| Code                    | HTTP | Means                                                            |
| ----------------------- | ---- | ---------------------------------------------------------------- |
| `INVALID_INPUT`         | 400  | A parameter or body field is missing or wrong; `detail` names it |
| `SPONSOR_REJECTED`      | 400  | The sponsor's allowlist refused the transaction                  |
| `MAINNET_DISABLED`      | 400  | Something points at mainnet; Horagon runs on devnet only         |
| `NOT_FOUND`             | 404  | No game, market, evidence or route there                         |
| `MARKET_CLOSED`         | 409  | The market no longer trades                                      |
| `MARKET_HALTED`         | 409  | Trading on the market is halted                                  |
| `SLIPPAGE_EXCEEDED`     | 409  | The price moved past the slippage limit                          |
| `MISSING_TOKEN_ACCOUNT` | 409  | A token account the transaction needs does not exist             |
| `INSUFFICIENT_FUNDS`    | 409  | Too little mUSDC, shares or SOL                                  |
| `RATE_LIMITED`          | 429  | Too many requests; `Retry-After` says when to retry              |
| `PROGRAM_ERROR`         | 422  | The program or pm-AMM refused; `programCode` holds its code      |
| `NETWORK`               | 502  | The RPC, database or faucet failed; an unexpected fault is 500   |
