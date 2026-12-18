/**
 * Broker Adapter abstraction for the long-term Trading Bot architecture.
 * - PaperBrokerAdapter: Active local simulation & order log.
 * - ZerodhaKiteAdapter: Frontend account connection + KiteConnect order payload preview.
 * - GrowwAdapter: Frontend account connection + Groww order payload preview.
 */

export class PaperBrokerAdapter {
  constructor(account = {}) {
    this.id = 'paper';
    this.name = 'Paper Trading (Simulated)';
    this.account = account;
  }

  async placeOrder(signalJson) {
    if (!signalJson || signalJson.action === 'HOLD') {
      return {
        executed: false,
        status: 'SKIPPED_HOLD',
        broker: this.name,
        message: 'Action is HOLD; no paper order placed.',
        timestamp: new Date().toISOString(),
      };
    }

    return {
      executed: true,
      status: 'FILLED_PAPER',
      orderId: `PAPER-${Date.now()}`,
      broker: this.name,
      symbol: signalJson.symbol,
      action: signalJson.action,
      entryPrice: signalJson.currentPrice,
      stopLoss: signalJson.stopLoss,
      targetPrice: signalJson.targetPrice,
      timestamp: new Date().toISOString(),
    };
  }
}

export class ZerodhaKiteAdapter {
  constructor(account = {}) {
    this.id = 'zerodha_kite';
    this.name = 'Zerodha Kite';
    this.account = account;
  }

  async placeOrder(signalJson) {
    if (!this.account?.connected) {
      return {
        executed: false,
        status: 'ACCOUNT_NOT_CONNECTED',
        broker: this.name,
        message: 'Connect your Zerodha Kite account in Settings first.',
        timestamp: new Date().toISOString(),
      };
    }

    if (!signalJson || signalJson.action === 'HOLD') {
      return {
        executed: false,
        status: 'SKIPPED_HOLD',
        broker: this.name,
        message: 'Action is HOLD; no Kite order prepared.',
        timestamp: new Date().toISOString(),
      };
    }

    return {
      executed: false,
      status: 'KITE_ORDER_PREVIEW_READY',
      broker: `${this.name} (${this.account.userId || 'User'})`,
      symbol: signalJson.symbol,
      action: signalJson.action,
      entryPrice: signalJson.currentPrice,
      stopLoss: signalJson.stopLoss,
      targetPrice: signalJson.targetPrice,
      previewPayload: {
        tradingsymbol: signalJson.symbol,
        exchange: signalJson.assetType === 'stock' ? 'NSE' : 'CRYPTO',
        transaction_type: signalJson.action,
        order_type: 'LIMIT',
        price: signalJson.currentPrice,
        stoploss: signalJson.stopLoss,
        squareoff: signalJson.targetPrice,
        product: 'MIS',
      },
      message: `Frontend Kite session active for ${this.account.userId || 'account'}; live order dispatch requires backend KiteConnect OAuth proxy (safe preview logged).`,
      timestamp: new Date().toISOString(),
    };
  }
}

export class GrowwAdapter {
  constructor(account = {}) {
    this.id = 'groww';
    this.name = 'Groww';
    this.account = account;
  }

  async placeOrder(signalJson) {
    if (!this.account?.connected) {
      return {
        executed: false,
        status: 'ACCOUNT_NOT_CONNECTED',
        broker: this.name,
        message: 'Connect your Groww account in Settings first.',
        timestamp: new Date().toISOString(),
      };
    }

    if (!signalJson || signalJson.action === 'HOLD') {
      return {
        executed: false,
        status: 'SKIPPED_HOLD',
        broker: this.name,
        message: 'Action is HOLD; no Groww order prepared.',
        timestamp: new Date().toISOString(),
      };
    }

    return {
      executed: false,
      status: 'GROWW_ORDER_PREVIEW_READY',
      broker: `${this.name} (${this.account.userId || 'User'})`,
      symbol: signalJson.symbol,
      action: signalJson.action,
      entryPrice: signalJson.currentPrice,
      stopLoss: signalJson.stopLoss,
      targetPrice: signalJson.targetPrice,
      previewPayload: {
        trading_symbol: signalJson.symbol,
        transaction_type: signalJson.action,
        order_type: 'LIMIT',
        price: signalJson.currentPrice,
        stop_loss: signalJson.stopLoss,
        target: signalJson.targetPrice,
      },
      message: `Frontend Groww session active for ${this.account.userId || 'account'}; live order dispatch requires backend Groww API integration (safe preview logged).`,
      timestamp: new Date().toISOString(),
    };
  }
}

export function getBrokerAdapter(platformId, account = {}) {
  switch (platformId) {
    case 'zerodha_kite':
      return new ZerodhaKiteAdapter(account);
    case 'groww':
      return new GrowwAdapter(account);
    case 'paper':
    default:
      return new PaperBrokerAdapter(account);
  }
}
