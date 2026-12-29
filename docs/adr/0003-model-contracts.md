# Model commands, identity and isolation

Accepted for the next breaking Models release. See the [implementation plan](0003/plan.md). This extends [ADR-0002](0002-one-model-interface.md) and supersedes its [reset and command access rules](0002/audit.md). The [command ordering guarantees](0002/command-order.md) still apply.

## One description, two storage strategies

Keep `model(initial, reducers?, options?)` and `model(describe, options?)`. Object instances share an immutable dictionary. A functional instance owns a graph. An object extension adds commands and shares the writer. It cannot restrict which fields a caller can patch. Export a narrower application interface when a business rule needs exclusive control of writes.

A functional description runs only for real instances. Its first successful batch fixes the public keys and kinds across scopes. Reject later mismatches with field diagnostics and roll back failed creation. Commands are directly addressable. Derived events live under `outputs`, reserved on functional models, and are read-only even before first creation. Public functional children live under `binding.instance.models`. Nested object models remain private. This removes ambiguity between event methods and child commands such as `map` or `bind` without duplicating declarations.

## Addresses and lifetimes

A list of ids addresses each distinct id once in first occurrence order. An array of commands preserves repeated deliveries in order per id. Repeated creation uses the first entry, upsert merges entries in order and set keeps the last value at the first position. Omit an addressed payload when its type permits undefined. Preserve explicitly typed unknown inputs. Use `instances.reset(idOrIds)` for targeted reset and `instances.resetAll()` for every instance. Missing ids never imply a bulk operation. Bound `instance.reset()` remains parameterless.

Reuse `instances.at` within one interface and owner for a string or the same selector store. Repeated reads share event identity, including Effector's replacement of a second reducer for the same store and event. Bindings follow addresses across recreation. A UI callback follows the original instance across rename, selection changes and unmount. Delete or successful restore invalidates it before any command attempt. Update, reset, move, upsert and set retaining an id keep it valid. No callback can reach a replacement, even in one tick.

Module-level declarations serve all scopes. Treat the global graph as its own context. Instance-owned bindings, selections, extensions, relation indexes, unions and normalizers require the owning scope and every upstream owner. Inherited commands keep their original owner. Foreign reads give empty projections without subscribing. Public event attempts stay observable in the caller, with no writes, selector execution or lifecycle delivery. Local effects, addFx and spawn reject with AbortError. Close the whole affected batch before abort callbacks. Fail creation for dependencies already cleared with clearNode. Preserve safe teardown of active graphs.

## Relations and documents

A field has one compatible ownership rule per active scope. Permit references to unloaded ids. Capture a union's members at declaration. Validate relation ownership by shared storage when declaring a normalizer. Reject conflicting parents for one child id before writing. Report preparation failures through an event. Keep set for complete documents and upsert for patches. Reconcile only the supplied parents, replacing supplied nested lists, clearing explicit empty lists and preserving omitted lists. Moves preserve identity. Lifecycle events follow related writes. Unbatched observers can see intermediate values. No rollback of effects or external observers is promised.

## Persistence and UI

Emit object snapshots with ids, instances and lastId. Read old snapshots without counters and ignore old aliases. Keep seed usable in fork without exposing the live writer. Validate unique ids, key sets, row structure and counters. Reject invalid replacement without changing live state. Distinguish broken root data from retryable individual functional trees. Keep explicit activation before hydration and lazy activation on addressed commands. Applications own schema migrations and codecs. The portable contract is a JSON round trip. Retain live cancellation and fresh signals on activation. Applications must exclude or encode signals embedded in arbitrary values. This retires the automatic sample signal encoding described in the previous guide.

React, Solid and Vue expose useModel with native reactivity and optional forceScope. Use a provider and strict mode for SSR. Check client commands in the hydrated scope and keep references stable when unrelated instances change.

## Cost and compatibility

Isolate Effector internals behind internal graph, subscription, scope, scheduling and SID operations. Support unmodified Effector >=23.4.4 <24 and preserve unbatched declaration order. Work in a fork should depend on its own subscribers. Reuse unchanged snapshot branches. Linear copying of a public dictionary is acceptable. Avoid quadratic batch removal and recomputation of unrelated dependent results. Measure time and retained memory separately from deterministic CI regression checks.

Remove superseded collection and lens machinery after migrating relevant tests. Keep the 0.12 process entry at /legacy isolated and limited to compatibility fixes. Keep one public factory despite the cost to tree shaking.
