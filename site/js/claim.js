import { CHAIN_HEX, CHAIN_ID, FALLBACK_GAS, MAX_SUPPLY, MERKLE_ROOT, TREASURY } from './config.js';
import {
  BadAnswer, decode, encode, isNoFunds, isRevert, isUserRejection, mintedTokenId, parseTokenURI, revertName,
} from './codec.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Which states each button action may start from.
const ALLOWED = {
  connect: ['disconnected'],
  switchChain: ['wrong-network'],
  claim: ['eligible', 'rejected'],
  keepWatching: ['pending'],
  readMetadata: ['confirmed'],
  refresh: [
    'mismatch', 'not-allowlisted', 'claimed', 'exhausted', 'in-flight', 'would-revert', 'no-gas',
    'read-error', 'send-failed', 'reverted',
  ],
};

// Holds one state object at a time and reports each change to onChange.
//
// `run` numbers each piece of work. Resetting or starting again raises it, and
// work that finds a newer number after an await stops without touching the state.
export class ClaimController {
  constructor({ deployment, provider = null, onChange = () => {}, sleep = wait, pollMs = 4000, maxPolls = 45 }) {
    Object.assign(this, { deployment, onChange, sleep, pollMs, maxPolls });
    this.provider = null;
    this.connected = false;
    this.account = null;
    this.chain = null;
    this.run = 0;
    if (deployment.error) this.set({ kind: 'config-error', detail: deployment.error });
    else if (deployment.address === null) this.set({ kind: 'not-deployed' });
    else this.set({ kind: 'no-wallet' });
    if (provider) this.setProvider(provider);
  }

  // Without a usable deployment the wallet is never touched.
  setProvider(provider) {
    if (this.state.kind !== 'no-wallet') return;
    this.provider = provider;
    provider.on?.('accountsChanged', (accounts) => this.accountsChanged(accounts));
    provider.on?.('chainChanged', (chainId) => this.chainChanged(chainId));
    this.set({ kind: 'disconnected' });
  }

  set(state) {
    this.state = { account: this.account, chain: this.chain, ...state };
    this.onChange(this.state);
  }

  request(method, params = []) {
    return this.provider.request({ method, params });
  }

  call(data, from) {
    const tx = { to: this.deployment.address, data };
    if (from) Object.assign(tx, { from, value: '0x0' });
    return this.request('eth_call', [tx, 'latest']);
  }

  reset() {
    this.run++;
    this.account = null;
    this.chain = null;
  }

  // Before the user connects there is no state to clear, and connecting itself
  // makes some wallets send these events. connect() reads both values afterwards.
  accountsChanged(accounts) {
    if (!this.connected) return undefined;
    const next = accounts?.[0]?.toLowerCase() ?? null;
    if (next !== null && next === this.account) return undefined;
    this.reset();
    if (next !== null) return this.refresh();
    this.connected = false;
    this.set({ kind: 'disconnected' });
    return undefined;
  }

  chainChanged(chainId) {
    if (!this.connected || Number(chainId) === this.chain) return undefined;
    this.reset();
    return this.refresh();
  }

  // The single entry point for the page's button.
  act(action) {
    return ALLOWED[action]?.includes(this.state.kind) ? this[action]() : undefined;
  }

  async connect() {
    const run = ++this.run;
    this.set({ kind: 'connecting' });
    try {
      await this.request('eth_requestAccounts');
    } catch (error) {
      if (run !== this.run) return;
      const note = isUserRejection(error) ? 'declined' : error?.code === -32002 ? 'open' : 'failed';
      this.set({ kind: 'disconnected', note });
      return;
    }
    if (run !== this.run) return;
    this.connected = true;
    await this.refresh();
  }

  async switchChain() {
    const run = ++this.run;
    this.set({ kind: 'switching' });
    try {
      await this.request('wallet_switchEthereumChain', [{ chainId: CHAIN_HEX }]);
    } catch (error) {
      if (run !== this.run) return;
      this.set({ kind: 'wrong-network', note: isUserRejection(error) ? 'declined' : 'failed' });
      return;
    }
    if (run === this.run) await this.refresh();
  }

  async refresh() {
    const run = ++this.run;
    this.set({ kind: 'checking' });
    const next = await this.safeInspect(run);
    if (run === this.run) this.set(next);
  }

  async safeInspect(run) {
    try {
      return await this.inspect(run);
    } catch {
      return { kind: 'read-error' };
    }
  }

  async identity() {
    const [accounts, chainId] = await Promise.all([this.request('eth_accounts'), this.request('eth_chainId')]);
    return { account: accounts?.[0]?.toLowerCase() ?? null, chain: Number(chainId) };
  }

  // Every check, in order. Ends in 'eligible' only when a claim would go through now.
  async inspect(run) {
    const { account, chain } = await this.identity();
    if (run !== this.run) return null;
    this.account = account;
    this.chain = chain;
    if (account === null) {
      this.connected = false;
      return { kind: 'disconnected' };
    }
    if (chain !== CHAIN_ID) return { kind: 'wrong-network' };

    const mismatch = await this.contractMismatch();
    if (mismatch) return { kind: 'mismatch', detail: mismatch };

    let claimed, supply, allowed;
    try {
      const answers = await Promise.all([
        this.call(encode.claimed(account)),
        this.call(encode.read('totalSupply')),
        this.call(encode.isAllowed(account)),
      ]);
      claimed = decode.bool(answers[0]);
      supply = decode.uint(answers[1]);
      allowed = decode.bool(answers[2]);
    } catch (error) {
      if (error instanceof BadAnswer || isRevert(error)) return { kind: 'mismatch', detail: 'the claim checks' };
      throw error;
    }
    if (claimed) return { kind: 'claimed', supply };
    if (supply !== 0n) return { kind: 'exhausted', supply, allowed };
    if (!allowed) return { kind: 'not-allowlisted', supply };

    // A claim already sent from this account, perhaps before a reload, does not
    // show in claimed() yet. An unconfirmed nonce is the sign of it.
    const [latest, pending] = await Promise.all([
      this.request('eth_getTransactionCount', [account, 'latest']),
      this.request('eth_getTransactionCount', [account, 'pending']),
    ]);
    if (BigInt(pending) > BigInt(latest)) return { kind: 'in-flight', supply };

    try {
      await this.call(encode.claim(), account);
    } catch (error) {
      if (isRevert(error)) return { kind: 'would-revert', supply, detail: revertName(error) };
      throw error;
    }

    if (!(await this.canPayGas(account))) return { kind: 'no-gas', supply };
    return { kind: 'eligible', supply };
  }

  async contractMismatch() {
    const code = await this.request('eth_getCode', [this.deployment.address, 'latest']);
    if (typeof code !== 'string' || /^0x0*$/.test(code)) return 'no code';
    const expected = [
      ['treasury', decode.address, TREASURY.toLowerCase()],
      ['merkleRoot', decode.bytes32, MERKLE_ROOT],
      ['MAX_SUPPLY', decode.uint, MAX_SUPPLY],
    ];
    for (const [name, read, value] of expected) {
      try {
        if (read(await this.call(encode.read(name))) !== value) return `${name}()`;
      } catch (error) {
        if (error instanceof BadAnswer || isRevert(error)) return `${name}()`;
        throw error;
      }
    }
    return null;
  }

  async canPayGas(account) {
    const balance = BigInt(await this.request('eth_getBalance', [account, 'latest']));
    if (balance === 0n) return false;
    const price = BigInt(await this.request('eth_gasPrice'));
    let gas = FALLBACK_GAS;
    try {
      gas = BigInt(await this.request('eth_estimateGas', [this.claimTx(account)]));
    } catch (error) {
      if (isNoFunds(error)) return false;
    }
    return balance >= gas * price;
  }

  claimTx(account) {
    return { from: account, to: this.deployment.address, data: encode.claim(), value: '0x0' };
  }

  // One click, at most one transaction. The state leaves 'eligible' before the
  // first await, so a second click finds nothing to act on.
  async claim() {
    const run = ++this.run;
    const account = this.account;
    this.set({ kind: 'checking', claiming: true });

    const next = await this.safeInspect(run);
    if (run !== this.run) return;
    if (next.kind !== 'eligible' || this.account !== account) {
      this.set(next);
      return;
    }

    let now;
    try {
      now = await this.identity();
    } catch {
      if (run === this.run) this.set({ kind: 'read-error' });
      return;
    }
    if (run !== this.run) return;
    if (now.account !== account || now.chain !== CHAIN_ID) {
      this.reset();
      await this.refresh();
      return;
    }

    this.set({ kind: 'signing' });
    let hash;
    try {
      // The chain ID lets the wallet refuse if its network moves while the prompt is open.
      hash = await this.request('eth_sendTransaction', [{ ...this.claimTx(account), chainId: CHAIN_HEX }]);
    } catch (error) {
      if (run !== this.run) return;
      this.set({ kind: isUserRejection(error) ? 'rejected' : isNoFunds(error) ? 'no-gas' : 'send-failed' });
      return;
    }
    if (run !== this.run) return;
    if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      this.set({ kind: 'send-failed' });
      return;
    }
    await this.watch(hash, account, run);
  }

  async keepWatching() {
    if (this.state.slow) await this.watch(this.state.hash, this.account, ++this.run);
  }

  async watch(hash, account, run) {
    this.set({ kind: 'pending', hash });
    for (let i = 0; i < this.maxPolls; i++) {
      const receipt = await this.request('eth_getTransactionReceipt', [hash]).catch(() => null);
      if (run !== this.run) return;
      if (receipt) {
        await this.settle(receipt, hash, account, run);
        return;
      }
      await this.sleep(this.pollMs);
      if (run !== this.run) return;
    }
    // A sped-up transaction confirms under another hash, so ask the contract too.
    const claimed = await this.call(encode.claimed(account)).then(decode.bool).catch(() => false);
    if (run !== this.run) return;
    this.set(claimed ? { kind: 'claimed', replaced: true } : { kind: 'pending', hash, slow: true });
  }

  async settle(receipt, hash, account, run) {
    if (Number(receipt.status) !== 1) {
      this.set({ kind: 'reverted', hash });
      return;
    }
    const tokenId = mintedTokenId(receipt, this.deployment.address, account);
    if (tokenId === null) this.set({ kind: 'no-mint', hash });
    else await this.loadMetadata(hash, tokenId, run);
  }

  async readMetadata() {
    if (this.state.metadata !== 'unavailable') return;
    await this.loadMetadata(this.state.hash, this.state.tokenId, ++this.run);
  }

  async loadMetadata(hash, tokenId, run) {
    const confirmed = { kind: 'confirmed', hash, tokenId };
    this.set({ ...confirmed, metadata: 'loading' });
    let metadata = 'unavailable';
    // The node answering this read may be a block behind the one that had the receipt.
    for (let i = 0; i < 3 && metadata === 'unavailable'; i++) {
      if (i > 0) await this.sleep(this.pollMs);
      if (run !== this.run) return;
      try {
        metadata = parseTokenURI(decode.string(await this.call(encode.tokenURI(tokenId))));
      } catch { /* tried again, then shown as unavailable */ }
    }
    if (run === this.run) this.set({ ...confirmed, metadata });
  }
}
