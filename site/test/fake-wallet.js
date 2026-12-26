// A simulated EIP-1193 wallet with a PST contract behind it. Test fixture only:
// the contract address, transaction hash and outsider below exist nowhere.
import { MERKLE_ROOT, TREASURY } from '../js/config.js';
import { SELECTORS, TRANSFER_TOPIC } from '../js/codec.js';

export const FIXTURE_CONTRACT = '0x' + 'c0'.repeat(20);
export const FIXTURE_HASH = '0x' + 'ab'.repeat(32);
export const MEMBER = TREASURY.toLowerCase();
export const OUTSIDER = '0x' + 'b0'.repeat(20);

const word = (value) => BigInt(value).toString(16).padStart(64, '0');
export const rpcError = (code, message, data) => Object.assign(new Error(message), { code, data });

export const METADATA = {
  name: 'Penrose kite',
  tile: 'Penrose kite',
  tile_id: 'aperiodic-01',
  words: [],
  place_value: 1,
  $PLACE: 1,
  holder_address: MEMBER,
  bound_key: null,
};

export function encodeString(value) {
  const hex = Buffer.from(value).toString('hex');
  return '0x' + word(0x20) + word(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
}

export function mintReceipt({ status = '0x1', to = MEMBER, id = 1, address = FIXTURE_CONTRACT } = {}) {
  const logs = status === '0x1'
    ? [{ address, topics: [TRANSFER_TOPIC, '0x' + word(0), '0x' + word(to), '0x' + word(id)], data: '0x' }]
    : [];
  return { status, transactionHash: FIXTURE_HASH, logs };
}

export class FakeWallet {
  constructor(options = {}) {
    Object.assign(this, {
      account: MEMBER,
      chain: '0xaa36a7',
      code: '0x60',
      treasury: '0x' + word(TREASURY),
      merkleRoot: MERKLE_ROOT,
      maxSupply: '0x' + word(28),
      supply: 0,
      claimedBy: [],
      balance: 10n ** 18n,
      nonce: { latest: 0, pending: 0 },
      receipt: mintReceipt(),
      metadata: METADATA,
      failures: {}, // method name to the error it throws
      before: {}, // method name to a function run before the answer
    }, options);
    this.calls = [];
    this.listeners = {};
  }

  on(event, listener) {
    (this.listeners[event] ??= []).push(listener);
  }

  async emit(event, value) {
    await Promise.all((this.listeners[event] ?? []).map((listener) => listener(value)));
  }

  count(method) {
    return this.calls.filter((call) => call.method === method).length;
  }

  async request({ method, params }) {
    this.calls.push({ method, params });
    await this.before[method]?.();
    if (this.failures[method]) throw this.failures[method];
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts': return this.account ? [this.account] : [];
      case 'eth_chainId': return this.chain;
      case 'wallet_switchEthereumChain': this.chain = params[0].chainId; return null;
      case 'eth_getCode': return this.code;
      case 'eth_getBalance': return '0x' + this.balance.toString(16);
      case 'eth_gasPrice': return '0x3b9aca00';
      case 'eth_estimateGas': return '0x1ccf0';
      case 'eth_getTransactionCount': return '0x' + this.nonce[params[1]].toString(16);
      case 'eth_sendTransaction': return FIXTURE_HASH;
      case 'eth_getTransactionReceipt': return this.receipt;
      case 'eth_call': return this.ethCall(params[0]);
      default: throw rpcError(-32601, `Unexpected ${method}`);
    }
  }

  ethCall({ from, to, data }) {
    if (to !== FIXTURE_CONTRACT) throw new Error('Call to another address');
    const args = data.slice(10);
    const account = '0x' + args.slice(24, 64);
    switch (data.slice(0, 10)) {
      case SELECTORS.treasury: return this.treasury;
      case SELECTORS.merkleRoot: return this.merkleRoot;
      case SELECTORS.MAX_SUPPLY: return this.maxSupply;
      case SELECTORS.totalSupply: return '0x' + word(this.supply);
      case SELECTORS.claimed: return '0x' + word(this.claimedBy.includes(account) ? 1 : 0);
      case SELECTORS.isAllowed:
        if (args.slice(64) !== word(0x40) + word(0)) throw new Error('Proof is not empty');
        return '0x' + word(account === MEMBER ? 1 : 0);
      case SELECTORS.claim:
        if (args !== word(0x20) + word(0)) throw new Error('Proof is not empty');
        if (!from) throw new Error('Claim simulated without an account');
        if (this.simulationError) throw this.simulationError;
        return '0x';
      case SELECTORS.tokenURI:
        if (!this.metadata) throw rpcError(3, 'execution reverted', '0x7e273289' + word(1));
        return encodeString('data:application/json;base64,' + Buffer.from(JSON.stringify(this.metadata)).toString('base64'));
      default: throw new Error(`Unexpected call ${data}`);
    }
  }
}
