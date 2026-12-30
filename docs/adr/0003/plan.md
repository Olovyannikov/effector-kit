# Implementing the model contracts

[Decision](../0003-model-contracts.md) · [Tracking issue #151](https://github.com/Olovyannikov/effector-kit/issues/151) · Target 0.14.0 · Versions stay unchanged until release.

For each stage reproduce the failure through a public interface, implement the smallest change and rerun the affected tests. Migrate consumers alongside each breaking change. The final documentation stage checks the complete migration. The question ranges refer to the design review.

## [1](https://github.com/Olovyannikov/effector-kit/issues/152). Record contracts and establish regression benchmarks

Q1–3, Q41, Q56. Record ADR-0003 and this dependency plan. Measure creation, cleanup, repeated bindings, writes, nested deletes, normalization, selection and computed work, SSR and interleaved forks. Exercise public APIs first. Report elapsed time and retained heap separately from deterministic assertions in CI.

## [2](https://github.com/Olovyannikov/effector-kit/issues/153). Isolate Effector internals and scope-owned subscriptions

Q5–6, Q11–13, Q44–46. Depends on stage 1. Separate Effector 23 graph, scope, subscriptions, scheduling and SID integration. Restrict instance projections and dependent selectors to every owner. Check empty foreign reads, observable attempts, AbortError, rollback and disposal. Reject already cleared dependencies. Preserve unbatched order while avoiding work proportional to a foreign fork on dispatch, creation and teardown. Check 23.4.4, 23.5.0 and 23.5.2.

## [3](https://github.com/Olovyannikov/effector-kit/issues/154). Separate commands, outputs and nested models

Q14–18, Q55. Depends on stage 2. Infer the interface once per definition after successful creation. Keep stable early commands. Expose read-only outputs and instance.models before the first creation. Remove event metadata guessing. Reserve outputs and report inconsistent keys and kinds. Cover early sample, spawn, nested SSR and rollback. Migrate consumers together with each change.

## [4](https://github.com/Olovyannikov/effector-kit/issues/155). Simplify object storage and align command contracts

Q7, Q19–23, Q42–43, Q47–48. Depends on stage 3. Retain one model factory and shared storage for extensions. Port historical public regressions and remove collection and lens operations from production. Isolate seed from runtime writes. Deduplicate addresses per command, introduce resetAll, preserve payload inference and document repeated writes. Keep /legacy and fixed snapshot fixtures.

## [5](https://github.com/Olovyannikov/effector-kit/issues/156). Track instance identity and reuse bindings

Q4, Q8–10, Q37, Q54. Depends on stage 4. Reuse at for identical owner, interface and address. Prevent caches retaining released scopes. Preserve address routing on replacement. Bind UI callbacks to one lifetime, follow rename, expire on delete or restore before emitting attempts. Test recreation in one tick, restored identical state and distinct owners.

## [6](https://github.com/Olovyannikov/effector-kit/issues/157). Enforce relation ownership and reconcile partial documents

Q24–29, Q49. Depends on stage 5. Reject conflicting relations and mismatched normalize parents. Preserve unloaded links. Freeze union membership. Add reconcile for explicit nested lists. Reject conflicting ownership within a document before any writes and expose normalization errors. Test moves, cascades and observation order with and without batching.

## [7](https://github.com/Olovyannikov/effector-kit/issues/158). Validate snapshots and update only changed branches

Q30–36. Depends on stage 6. Canonicalize object snapshots, validate structure on restore and hydration, preserve old inputs and isolate recoverable functional failures. Keep lazy activation and live cancellation. Retire automatic persistence of embedded signals. Reuse unchanged saved branches and check JSON round trips, nested data and private changes.

## [8](https://github.com/Olovyannikov/effector-kit/issues/159). Scale bulk operations and dependent computations

Q38–40. Depends on stage 7. Replace repeated linear membership checks during deletes, cascades and replacement. Share selection work. Track computed dependencies including missing and changing links, preserve references and detect cycles. Measure 1,000 and 10,000 rows and verify unaffected branches and interleaved scopes.

## [9](https://github.com/Olovyannikov/effector-kit/issues/160). Verify lifetime and hydration across all UI adapters

Q50–53. Depends on stage 8. Keep useModel as the sole hook. Add forceScope, retain callbacks after unmount while the instance lives, check provider isolation and stable references. Exercise server rendering, client hydration after activation and first client command for both forms in React, Vue and Solid using packaged builds.

## [10](https://github.com/Olovyannikov/effector-kit/issues/161). Migrate examples and document the breaking changes

Q1–55. Depends on stage 9. Update apps, guides in both languages, API reference, migration examples, README, changelog, agent skill and generated documentation inputs. Verify Todo, Tree Todo, Booking, Notes and Food against the new public interfaces. Preserve the Forms boundary.

## [11](https://github.com/Olovyannikov/effector-kit/issues/162). Verify the release candidate without publishing

Q56. Depends on stage 10. Run lint, typecheck, tests, builds, docs:build and release:smoke. Check the supported Effector matrix, ESM, CJS, declarations, legacy snapshots, adapters and performance against the baseline. Record the results. Leave versions, npm publication and merging to a separate release decision.

## Local verification

The starting Models build (`e362a4b`) passed 830 tests. The same 51 contract and React tests produced 17 failures on the merge commit of PR #163 (`e1c855b`) and seven on `b9ee79a`. All 51 passed after the fixes to projection updates, UI callbacks and nested snapshot deletion. Seven additional tests for late projections, extension bindings and inherited UI commands failed on the merge commit of PR #164 (`e1192cc`). All 58 contract and React tests passed after the extension lifetime fixes.

With six more contract tests, five of the 64 contract and React tests failed on `42b62d5`. All 64 passed after fixing selection lifetimes, shared collection stores and command ownership. A separate Node run with exposed GC retained a public store after removing its owner and the global row. Weak references to the original row stayed live on `42b62d5` for `computed`, `union`, `filter` and `at`. The updated build released the row in all four cases.

The same 192 contract, projection lifetime and React tests produced eight failures on the merge commit of PR #165 (`109225b`) and passed after the cleanup changes. In a separate Node check, one write in a fresh fork populated 509 registry entries after 100 extension bindings were created and disposed in another fork. The updated build populated nine entries, matching the run without bindings. In one long-lived fork, the registry size was unchanged between cycles 1 and 101 for each of `computed`, `union`, `filter` and `at`.

Seven more tests cover activation with a mapped selection, first and repeated reads during deletion, cleared public units and retained object and functional bindings. Of the 199 contract, projection lifetime and React tests, 12 failed on `109225b` and six failed on `7547d42`. All 199 passed after the fixes.

The next 206 contract, projection lifetime and React tests produced nine failures on the merge commit of PR #166 (`39547de`). All passed after fixing rollback, exported projection updates, batched address and row resets, late selection reads and cleanup. In a separate Node run with exposed GC, reading a retained binding's state after each deletion grew the fork registry from 11 entries on the first cycle to 49 on the twentieth. The updated build stayed at ten entries and released all 20 local selector objects.

Seven additional tests exercise first reads during cleanup, failed batches, selector chains and a fallback address from a foreign fork. Of the 213 contract, projection lifetime and React tests, 15 failed on `39547de` and six failed on `234eb3a`. All 213 passed after the fixes. A separate Node run kept the public address used by a second binding alive after deletion. The updated build released all 20 private selector objects. On `234eb3a` all 20 survived.

The updated workspace passed 1,190 tests, including 921 for Models, 140 for Forms and 129 for the examples. Lint, type checking, the workspace build and the documentation build passed. The packed builds passed ESM, CJS and TypeScript checks with bundler and Node16 resolution. In JSDOM, React, Solid and Vue hydrated the server DOM and handled the first edit for both model forms.

Models passed 916 tests on Effector 23.4.4 (excluding the five examples that require `perform`) and 921 each on 23.5.0 and 23.5.2. The subscription adapter depends on Effector 23 iterating graph edges and state reference dependencies with `next.forEach` and `before.forEach`. Rerun the matrix when upgrading Effector.

## Benchmark results

Run `pnpm bench:models` on the same hardware for comparisons. The baseline in the table is `e362a4b`. Both runs used Node 24.11.1 and Effector 23.5.2. Timings are medians of five iterations after one warm-up per operation, from one run per build. CI checks counts and correctness. Times and heap deltas vary between runs.

| Operation | Baseline | Updated |
| --- | ---: | ---: |
| New units for 200 repeated object bindings | 2,600 | 0 |
| New units for 200 repeated functional bindings | 4,000 | 0 |
| Normalization, 1,000 / 10,000 rows | 3.93 / 25.31 ms | 4.24 / 25.00 ms |
| Cascade, 1,000 / 10,000 rows | 2.82 / 149.12 ms | 2.09 / 20.89 ms |
| One edit with selection and computed, 1,000 / 10,000 rows | 2.09 / 12.70 ms | 2.19 / 12.72 ms |
| Predicates after one edit, 10,000 rows | 30,000 calls | 10,000 calls |
| Computations after one edit, 10,000 rows | 5,001 calls | 2 calls |
| 100 edits in 1,000 persistent processes | 43.74 ms | 17.35 ms |
| 1,000 sends, 0 / 1,000 foreign subscribers | 1.81 / 442.96 ms | 1.29 / 1.13 ms |

The normalizer now skips nested fields before reading their values. It reads a list supplied by a getter once. In two additional comparisons, we alternated the baseline and updated builds in one Node process, dropping four warm-ups and taking the median of 20 iterations per build. For 10,000 rows, baseline and updated times were 22.53 and 22.51 ms in the first run, then 21.43 and 21.41 ms in the second. These differences are within measurement noise. The 1,000-row case took longer in the standard benchmark.

Using the same alternating method against the merge commit of PR #163 (`e1c855b`), normalizing 10,000 rows took 25.24 vs 22.32 ms and 26.11 vs 23.05 ms. The inputs were 10,000 parents with one child each. Timings exclude deletion between iterations.

The edit still scans all rows for membership even though it recomputes only two dependent values. For 200 repeated object and functional bindings the measured heap deltas fell from 5,509 and 10,436 KiB to −4 and 0 KiB respectively. The small negative delta reflects GC noise.

The separate `pnpm bench:memory` test created 1,000 distinct rows without bindings. The object model used about 50 KiB and added no units. The functional model with one store and one event used 53,437 KiB and added 17,000 units. The estimate of 54 KiB per functional instance exceeds the 48 KiB in the previous guide. That earlier figure came from a separate run, so the difference is approximate.
