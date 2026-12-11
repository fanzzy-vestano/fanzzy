# Fanzzy Architecture and Stability Notes

This document describes the current local source tree, including unpublished modularization changes. It is not evidence that the same source is deployed. POS internals are intentionally outside this document's scope.

## Runtime shape

The storefront route in `app/page.tsx` is still the main composition point. It owns React state, effects, rendering, and orchestration between catalog, cart, customer session, checkout, and order features. Extracted modules own only the responsibilities listed below; they do not own the entire feature lifecycle.

```mermaid
flowchart TD
  Page[Storefront app/page.tsx]
  Catalog[Catalog modules]
  Cart[Pure cart logic]
  Wishlist[Pure wishlist logic]
  Selector[Pure storefront selector]
  Cancel[Customer cancellation rules]
  Storage[Browser storage adapter]
  Event[Storage persistence event contract]
  Notice[Storage notice UI]
  API[Site API client]
  Worker[Worker route dispatcher]
  Supabase[Supabase client and catalog access]
  Razorpay[Checkout and payment routes]

  Page --> Catalog
  Page --> Cart
  Page --> Wishlist
  Page --> Selector
  Page --> Cancel
  Page --> Storage
  Storage --> Event
  Event --> Notice
  Page --> API
  API --> Worker
  Page --> Supabase
  Page --> Razorpay
```

## Ownership and interfaces

| Area | Current owner | Public boundary | State and side effects retained elsewhere |
| --- | --- | --- | --- |
| Cart transformations | `lib/cart-logic.ts` | Cart identity, merge, quantity, stock-limit, and line-metadata helpers | `app/page.tsx` still owns React cart state, guest/account readiness, storage reads/writes, cleanup, and checkout handoff. |
| Wishlist operations | `lib/wishlist-logic.ts` | `hasWishlistId`, `toggleWishlistId` | The storefront owns wishlist state and UI. No persistence or account ownership was added by these extractions. |
| Storefront product selection | `lib/catalog/storefront-product-selector.ts` | `selectStorefrontProducts` accepts products, search/sort inputs, a category predicate, and a customer-price function | The page owns category/section rules, customer-price calculation, source data, React state, and rendering. |
| Category normalization and resolution | `lib/catalog-categories.ts` | Normalization, merging, counting, and resolver helpers | Storefront category assembly and some category decisions remain in `app/page.tsx`; admin category counts have separate semantics. Do not unify similar rules without equivalence tests. |
| Catalog mapping and visibility | `lib/catalog/public-catalog-mapper.ts`, `lib/catalog/catalog-visibility.ts`, `lib/catalog/category-counts.ts` | Mapping, filtering, and count helpers used by catalog flows | Data fetching and UI state remain with their callers; Supabase access remains in `lib/supabase/catalog.ts`. |
| Customer cancellation eligibility | `lib/customer-cancellation.ts` | `getCustomerCancellationEligibility(order, now?)` plus cancellation reason/record contracts | The page owns cancellation UI, requests, and order refresh. This helper does not authorize or execute a cancellation. |
| Browser persistence | `lib/browser-storage.ts` | Shared storage operations and persistence readiness | Callers still own feature-specific keys, serialization, recovery, and state transitions. Storage remains a shared cross-feature service. |
| Persistence warning event | `lib/storage-persistence-event.ts` | `STORAGE_PERSISTENCE_EVENT` and `{ persistent: boolean }` detail | `lib/browser-storage.ts` dispatches it; `app/storage-notice.tsx` subscribes and renders the notice. |
| HTTP service boundary | `lib/site-api-client.ts` and `worker/site-api.ts` | URL selection, request helpers, and Worker routing | Route handlers own endpoint-specific authorization and behavior. Paths, methods, headers, payloads, and response shapes are compatibility contracts. |
| Authentication/session | `lib/customer-auth-client.ts`, `lib/customer-session-bridge.ts`, and customer-auth route handlers | Customer token/session helpers and API contracts | Session restoration and coordination with storefront state still span the page and route handlers. |
| Checkout/payment | `lib/checkout-request.ts`, `lib/payment-availability.ts`, Razorpay API routes, and `app/page.tsx` | Bounded request and payment-availability helpers plus server routes | The page still coordinates checkout UI and the gateway handoff. Order creation, verification, idempotency, and finalization remain integration-sensitive. |

## Main data flow

1. The storefront composes catalog data from its data-access modules and owns the active query, category, section, and sort state.
2. `selectStorefrontProducts` applies text matching and sort rules. The caller injects the current category predicate and customer-price calculation, so those policies stay owned by the storefront.
3. Cart and wishlist helpers transform values passed to them; they do not persist data or call APIs. The page coordinates those results with UI state and existing storage/API flows.
4. Browser storage reports persistence availability through the shared event contract. The notice listens for that event; it does not own storage recovery.
5. Customer cancellation eligibility is calculated locally from order status, shipment state, creation time, and the supplied/current clock. The server/API remains responsible for actual cancellation behavior and authorization.
6. Site API helpers route requests to the configured local or Worker base. Supabase and Razorpay operations remain behind their existing clients and route handlers.

## Integration boundaries

- Cloudflare/Worker route names, aliases, bindings, and request contracts must remain stable unless a coordinated backend/configuration change is separately authorized.
- Supabase table, RPC, authentication, storage, session, and RLS assumptions must be preserved by frontend refactors. Local source inspection does not prove deployed configuration.
- Razorpay order creation, checkout response handling, signature verification, webhook processing, idempotency, and order/payment status transitions are service contracts. No external transaction or live-service validation is implied by local tests.
- Secrets and credential values do not belong in this document or frontend code. Use only the project's established local test configuration for authorized sandbox validation.

## Regression testing

- Pure logic tests should use Node's test runner and deterministic inputs. The explicit `test:unit` list includes the cart, wishlist, selector, and cancellation-eligibility tests.
- `tests/no-network.cjs` blocks fetch, HTTP(S), and socket access for isolated unit runs. Service integration tests must use fixtures or mocks unless a separately approved sandbox is available.
- Catalog tests cover category behavior and public mapping. Storage resilience/persistence, checkout/payment, session, and order tests should remain explicit and must not be treated as proof of live service behavior.
- Before changing a feature boundary, test the public helper contract, its caller wiring, and the surrounding workflow. Keep full typecheck, lint, and build results separate from focused unit results.

## Intentionally retained coupling and limitations

- `app/page.tsx` remains a high-coupling storefront orchestrator. Cart persistence and identity transitions, customer session restoration, checkout/payment coordination, and customer order actions still share page-level state and effects.
- The browser storage adapter is shared infrastructure. Feature-specific persistence schemas and migration behavior are not yet behind independent feature-owned adapters.
- Wishlist state has pure operations but no independently defined persistence or account-ownership contract.
- Storefront and admin category decisions can look similar while having different normalization purposes; maintain separate policies until behavior equivalence is demonstrated.
- Admin and POS have not been changed as part of this modularization continuation. POS internals are not assessed here.
- The approved worktree currently has no local `node_modules`. A full project typecheck, lint, build, and dependency-backed integration validation require an authorized compatible environment. This document does not certify release readiness.
