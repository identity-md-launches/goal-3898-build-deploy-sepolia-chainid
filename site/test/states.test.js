import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDeployment } from '../js/config.js';
import { ClaimController } from '../js/claim.js';
import { describe } from '../js/view.js';
import { SELECTORS } from '../js/codec.js';
import {
  FakeWallet, FIXTURE_CONTRACT, FIXTURE_HASH, MEMBER, METADATA, mintReceipt, OUTSIDER, rpcError,
} from './fake-wallet.js';

const deployed = parseDeployment({ chainId: 11155111, address: FIXTURE_CONTRACT, deployTx: null, deployBlock: null });

function page(wallet, deployment = deployed, options = {}) {
  const seen = [];
  const controller = new ClaimController({
    deployment, provider: wallet, sleep: async () => {}, maxPolls: 3,
    onChange: (state) => seen.push(describe(state, deployment)),
    ...options,
  });
  return {
    controller,
    seen,
    view: () => seen.at(-1),
    kind: () => controller.state.kind,
    // Clicks the button as shown. A disabled button does nothing.
    click: async () => {
      const { action } = seen.at(-1).button;
      if (action) await controller.act(action);
    },
  };
}

async function connected(options, pageOptions) {
  const wallet = new FakeWallet(options);
  const p = page(wallet, deployed, pageOptions);
  await p.click();
  return { wallet, ...p };
}

// Checks the state and title, and that nothing has been sent.
function shows(p, kind, title, buttonOn) {
  assert.equal(p.kind(), kind);
  assert.match(p.view().title, title);
  assert.equal(p.view().button.action !== null, buttonOn);
  if (p.wallet) assert.equal(p.wallet.count('eth_sendTransaction'), 0);
}

test('the shipped deployment.json is null throughout, or a complete valid record', () => {
  const raw = JSON.parse(readFileSync(new URL('../deployment.json', import.meta.url)));
  assert.deepEqual(Object.keys(raw), ['chainId', 'address', 'deployTx', 'deployBlock']);
  assert.equal(parseDeployment(raw).error, undefined);
  const { chainId, ...values } = raw;
  assert.equal(chainId, 11155111);
  assert.equal(new Set(Object.values(values).map((value) => value === null)).size, 1);
});

test('not deployed: the wallet is never touched', async () => {
  const wallet = new FakeWallet();
  const p = page(wallet, parseDeployment({ chainId: 11155111, address: null, deployTx: null, deployBlock: null }));
  shows(p, 'not-deployed', /not deployed/, false);
  for (const action of ['connect', 'switchChain', 'refresh', 'claim']) await p.controller.act(action);
  assert.equal(wallet.calls.length, 0);
  assert.deepEqual(wallet.listeners, {});
});

test('bad deployment.json: claiming is off', () => {
  const good = { chainId: 11155111, address: FIXTURE_CONTRACT, deployTx: null, deployBlock: null };
  for (const bad of [
    null, [], {}, { ...good, chainId: 1 }, { ...good, address: '0x12' }, { ...good, address: undefined },
    { ...good, address: '0x' + '0'.repeat(40) }, { ...good, deployTx: '0x12' }, { ...good, deployBlock: '5' },
  ]) {
    shows(page(new FakeWallet(), parseDeployment(bad)), 'config-error', /not set up correctly/, false);
  }
});

test('no wallet', () => {
  shows(page(null), 'no-wallet', /No wallet found/, false);
});

test('not connected: nothing is asked of the wallet before the click', async () => {
  const wallet = new FakeWallet();
  const p = page(wallet);
  shows(p, 'disconnected', /Connect a wallet/, true);
  await wallet.emit('accountsChanged', [MEMBER]);
  await wallet.emit('chainChanged', '0x1');
  assert.equal(wallet.calls.length, 0);
});

test('connection declined', async () => {
  const p = await connected({ failures: { eth_requestAccounts: rpcError(4001, 'User rejected') } });
  shows(p, 'disconnected', /Connect a wallet/, true);
  assert.match(p.view().body, /declined/);
});

test('wrong network: offers the switch, then checks again on Sepolia', async () => {
  const p = await connected({ chain: '0x1' });
  shows(p, 'wrong-network', /Wrong network/, true);
  assert.equal(p.wallet.count('eth_call'), 0);
  await p.click();
  assert.deepEqual(p.wallet.calls.find((c) => c.method === 'wallet_switchEthereumChain').params, [{ chainId: '0xaa36a7' }]);
  shows(p, 'eligible', /can claim/, true);
});

test('wrong network: a declined switch stays there', async () => {
  const p = await connected({ chain: '0x1', failures: { wallet_switchEthereumChain: rpcError(4001, 'no') } });
  await p.click();
  shows(p, 'wrong-network', /Wrong network/, true);
  assert.match(p.view().body, /declined/);
});

test('mismatched contract: no code, or a different treasury, root, cap or answer shape', async () => {
  const one = '0x' + '1'.padStart(64, '0');
  for (const wrong of [{ code: '0x' }, { treasury: one }, { merkleRoot: one }, { maxSupply: one }, { treasury: '0x' }]) {
    const p = await connected(wrong);
    shows(p, 'mismatch', /does not match/, true);
    assert.equal(p.view().button.action, 'refresh');
  }
});

test('not allowlisted', async () => {
  shows(await connected({ account: OUTSIDER }), 'not-allowlisted', /not on the allowlist/, true);
});

test('already claimed', async () => {
  shows(await connected({ supply: 1, claimedBy: [MEMBER] }), 'claimed', /already claimed/, true);
});

test('exhausted: also for the address that received the token by transfer', async () => {
  const p = await connected({ account: OUTSIDER, supply: 1, claimedBy: [MEMBER], metadata: { ...METADATA, holder_address: OUTSIDER } });
  shows(p, 'exhausted', /one available claim is gone/, true);
  assert.match(p.view().body, /one mint in total/);
  assert.deepEqual(p.view().facts.at(-1), ['Minted', '1 of 28']);
});

test('exhausted: an allowed address that has not claimed is still stopped', async () => {
  shows(await connected({ supply: 1 }), 'exhausted', /one available claim is gone/, true);
});

test('eligible with no gas: zero, or less than the fee', async () => {
  for (const balance of [0n, 1000n]) {
    shows(await connected({ balance }), 'no-gas', /need Sepolia ETH for gas/, true);
  }
});

test('eligible: simulated from the account, and not sent', async () => {
  const p = await connected();
  shows(p, 'eligible', /can claim one token/, true);
  const simulated = p.wallet.calls.find((c) => c.method === 'eth_call' && c.params[0].data.startsWith(SELECTORS.claim));
  assert.equal(simulated.params[0].from, MEMBER);
  assert.equal(simulated.params[0].value, '0x0');
});

test('simulation fails: names the reason and stays off', async () => {
  const p = await connected({ simulationError: rpcError(-32603, 'Internal', { code: 3, data: '0x64a0ae92' + '0'.repeat(64) }) });
  shows(p, 'would-revert', /would fail/, true);
  assert.match(p.view().body, /does not accept ERC-721/);
  assert.equal(p.view().button.action, 'refresh');
});

test('unconfirmed transaction from the same account: no second claim is offered', async () => {
  shows(await connected({ nonce: { latest: 4, pending: 5 } }), 'in-flight', /unconfirmed transaction/, true);
});

test('unreadable network', async () => {
  const p = await connected({ failures: { eth_getCode: rpcError(-32005, 'limit exceeded') } });
  shows(p, 'read-error', /Could not read/, true);
  p.wallet.failures = {};
  await p.click();
  assert.equal(p.kind(), 'eligible');
});

test('rejected in the wallet: can be tried again by another click', async () => {
  const p = await connected({ failures: { eth_sendTransaction: rpcError(4001, 'User denied') } });
  await p.click();
  assert.equal(p.kind(), 'rejected');
  assert.match(p.view().body, /Nothing was sent/);
  assert.equal(p.wallet.count('eth_sendTransaction'), 1);
  p.wallet.failures = {};
  await p.click();
  assert.equal(p.kind(), 'confirmed');
});

test('send failed for another reason: no direct resend', async () => {
  const p = await connected({ failures: { eth_sendTransaction: rpcError(-32000, 'timeout') } });
  await p.click();
  assert.equal(p.kind(), 'send-failed');
  assert.equal(p.view().button.action, 'refresh');
});

test('pending: links the transaction, and keeps waiting without resending', async () => {
  const p = await connected({ receipt: null });
  await p.click();
  const first = p.seen.find((v) => /Claim sent/.test(v.title));
  assert.equal(first.button.action, null);
  assert.deepEqual(first.links[0], {
    label: 'Transaction on Etherscan', href: `https://sepolia.etherscan.io/tx/${FIXTURE_HASH}`,
  });
  assert.equal(p.kind(), 'pending');
  assert.match(p.view().title, /Still waiting/);
  p.wallet.receipt = mintReceipt();
  await p.click();
  assert.equal(p.kind(), 'confirmed');
  assert.equal(p.wallet.count('eth_sendTransaction'), 1);
});

test('pending: a claim replaced in the wallet is found in the contract', async () => {
  const p = await connected({ receipt: null });
  p.wallet.before.eth_sendTransaction = () => { p.wallet.claimedBy = [MEMBER]; p.wallet.supply = 1; };
  await p.click();
  assert.equal(p.kind(), 'claimed');
  assert.match(p.view().body, /different transaction/);
});

test('reverted', async () => {
  const p = await connected({ receipt: mintReceipt({ status: '0x0' }) });
  await p.click();
  assert.equal(p.kind(), 'reverted');
  assert.match(p.view().title, /failed on the network/);
  assert.equal(p.view().metadata.length, 0);
});

test('confirmed: takes the ID from the mint, links it and shows the metadata', async () => {
  const receipt = mintReceipt({ id: 1 });
  // Neither another contract's mint nor a mint to someone else counts.
  receipt.logs.unshift(...mintReceipt({ id: 7, address: OUTSIDER }).logs, ...mintReceipt({ id: 8, to: OUTSIDER }).logs);
  const p = await connected({ receipt });
  await p.click();
  assert.equal(p.kind(), 'confirmed');
  assert.equal(p.view().title, 'Token 1 is yours');
  assert.equal(p.view().links[0].href, `https://sepolia.etherscan.io/nft/${FIXTURE_CONTRACT}/1`);
  assert.deepEqual(Object.fromEntries(p.view().metadata), {
    Name: 'Penrose kite', Tile: 'Penrose kite', 'Tile ID': 'aperiodic-01', Words: 'none',
    $PLACE: '1', 'Place value': '1', Holder: MEMBER, 'Bound key': 'none',
  });
});

test('confirmed: an eintile piece shows its label as its only word', async () => {
  const p = await connected({
    receipt: mintReceipt({ id: 6 }),
    metadata: { ...METADATA, name: 'eintile-02', tile: 'eintile-02', tile_id: 'eintile-02', words: ['eintile-02'] },
  });
  await p.click();
  assert.equal(Object.fromEntries(p.view().metadata).Words, 'eintile-02');
});

test('confirmed: unreadable metadata does not hide the mint, and can be read later', async () => {
  const p = await connected({ metadata: null });
  await p.click();
  assert.equal(p.view().title, 'Token 1 is yours');
  assert.match(p.view().body, /could not be read/);
  p.wallet.metadata = METADATA;
  await p.click();
  assert.equal(p.view().metadata.length, 8);
});

test('status 1 without a mint is not shown as a claim', async () => {
  const p = await connected({ receipt: mintReceipt({ to: OUTSIDER }) });
  await p.click();
  assert.equal(p.kind(), 'no-mint');
  assert.equal(p.view().button.action, null);
});

test('sending: zero value, empty proof, once for two quick clicks', async () => {
  const p = await connected();
  await Promise.all([p.controller.act('claim'), p.controller.act('claim')]);
  const sent = p.wallet.calls.filter((c) => c.method === 'eth_sendTransaction');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].params, [{
    from: MEMBER, to: FIXTURE_CONTRACT, value: '0x0', chainId: '0xaa36a7',
    data: SELECTORS.claim + '20'.padStart(64, '0') + '0'.repeat(64),
  }]);
});

test('sending: account and network are the last reads, after a fresh simulation', async () => {
  const p = await connected();
  p.wallet.calls.length = 0;
  await p.click();
  const methods = p.wallet.calls.map((c) => c.method);
  const send = methods.indexOf('eth_sendTransaction');
  assert.deepEqual(methods.slice(send - 2, send).sort(), ['eth_accounts', 'eth_chainId']);
  assert.ok(p.wallet.calls.slice(0, send).some((c) => c.params[0]?.data?.startsWith(SELECTORS.claim)));
});

test('sending: any change since the check stops the claim', async () => {
  const changes = [
    [{ claimedBy: [MEMBER], supply: 1 }, 'claimed'],
    [{ supply: 1 }, 'exhausted'],
    [{ account: OUTSIDER }, 'not-allowlisted'],
    [{ chain: '0x1' }, 'wrong-network'],
    [{ merkleRoot: '0x' + '2'.repeat(64) }, 'mismatch'],
    [{ account: null }, 'disconnected'],
  ];
  for (const [change, kind] of changes) {
    const p = await connected();
    Object.assign(p.wallet, change);
    await p.click();
    assert.equal(p.kind(), kind);
    assert.equal(p.wallet.count('eth_sendTransaction'), 0);
  }
});

test('sending: a silent account or network change during the last checks stops the claim', async () => {
  for (const [change, kind] of [[{ account: OUTSIDER }, 'not-allowlisted'], [{ chain: '0x1' }, 'wrong-network']]) {
    const p = await connected();
    p.wallet.before.eth_estimateGas = () => { Object.assign(p.wallet, change); };
    await p.click();
    assert.equal(p.kind(), kind);
    assert.equal(p.wallet.count('eth_sendTransaction'), 0);
  }
});

test('accountsChanged clears the old account and checks the new one', async () => {
  const p = await connected();
  await p.click();
  assert.equal(p.kind(), 'confirmed');
  p.wallet.account = OUTSIDER;
  Object.assign(p.wallet, { supply: 1, claimedBy: [MEMBER] });
  const from = p.seen.length;
  await p.wallet.emit('accountsChanged', [OUTSIDER]);
  assert.equal(p.kind(), 'exhausted');
  const shown = JSON.stringify(p.seen.slice(from));
  assert.ok(!shown.includes(MEMBER) && !shown.includes(FIXTURE_HASH));
  p.wallet.account = null;
  await p.wallet.emit('accountsChanged', []);
  assert.equal(p.kind(), 'disconnected');
  assert.deepEqual(p.view().facts, []);
});

test('chainChanged clears the state and checks again', async () => {
  const p = await connected();
  p.wallet.chain = '0x1';
  await p.wallet.emit('chainChanged', '0x1');
  shows(p, 'wrong-network', /Wrong network/, true);
  assert.deepEqual(p.view().facts.at(-1), ['Your network', 'Chain 1']);
});

test('a change during the checks or the wallet prompt drops the older work', async () => {
  for (const method of ['eth_estimateGas', 'eth_sendTransaction', 'eth_getTransactionReceipt']) {
    const p = await connected();
    p.wallet.before[method] = async () => {
      p.wallet.before = {};
      p.wallet.account = OUTSIDER;
      await p.wallet.emit('accountsChanged', [OUTSIDER]);
    };
    await p.click();
    assert.equal(p.kind(), 'not-allowlisted', method);
    assert.equal(p.wallet.count('eth_sendTransaction'), method === 'eth_estimateGas' ? 0 : 1);
  }
});
