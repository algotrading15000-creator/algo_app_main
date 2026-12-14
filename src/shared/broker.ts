import type {
  AccountSummary,
  OrderRecord,
  PlaceOrderRequest,
  PositionRecord,
} from './paperTypes.ts';

/**
 * Shared Broker interface implemented by PaperBroker today.
 * Future strategies and a future live broker implementation will communicate strictly through this interface.
 */
export interface Broker {
  placeOrder(request: PlaceOrderRequest): Promise<OrderRecord>;
  cancelOrder(orderId: string): Promise<OrderRecord>;
  getOrders(): Promise<OrderRecord[]>;
  getPositions(): Promise<PositionRecord[]>;
  getFunds(): Promise<AccountSummary>;
}
