import type { Effect } from 'effector';

import type { PlacedOrder } from '../types';
import {
  authorizeFx,
  captureFx,
  confirmOrderFx,
  loadRestaurantsFx,
  refundFx,
  releaseFx,
  reserveFx,
  voidFx,
} from './index';
import { restaurants } from './mocks';

type Handlers = Map<Effect<any, any, any>, (params: any) => unknown>;

/**
 * Handlers of the backend for tests: every request answers at once and
 * succeeds. A test replaces the ones it needs.
 */
export function backend(overrides: Handlers = new Map()): Handlers {
  let payments = 0;

  return new Map<Effect<any, any, any>, (params: any) => unknown>([
    [loadRestaurantsFx, () => restaurants],
    [reserveFx, () => undefined],
    [releaseFx, () => undefined],
    [authorizeFx, () => `payment-${(payments += 1)}`],
    [captureFx, () => undefined],
    [voidFx, () => undefined],
    [refundFx, () => undefined],
    [confirmOrderFx, (order: PlacedOrder) => order],
    ...overrides,
  ]);
}
