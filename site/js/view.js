import { CHAIN_ID, EXPLORER, MAX_SUPPLY } from './config.js';

const recheck = { label: 'Check again', action: 'refresh' };
const off = (label) => ({ label, action: null });

const REVERTS = {
  AlreadyClaimed: 'The contract says this address has already claimed.',
  InvalidProof: 'The contract says this address is not on the allowlist.',
  SoldOut: 'The contract says no places are left.',
  ERC721InvalidReceiver: 'This account is a contract that does not accept ERC-721 tokens.',
};

// What each state shows: tone, title, body and one button.
const VIEWS = {
  'config-error': (s) => ({
    tone: 'stop', title: 'This copy of the page is not set up correctly',
    body: `${s.detail} Claiming is off.`, button: off('Claiming is off'),
  }),
  'not-deployed': () => ({
    tone: 'idle', title: 'The collection is not deployed',
    body: 'There is no contract to claim from yet, so the wallet button is off.', button: off('Claiming is off'),
  }),
  'no-wallet': () => ({
    tone: 'stop', title: 'No wallet found',
    body: 'Open this page in a browser with an Ethereum wallet extension, or in your wallet app’s own browser.',
    button: off('No wallet found'),
  }),
  disconnected: (s) => ({
    tone: 'ready', title: 'Connect a wallet to check your address',
    body: {
      declined: 'You declined the connection. Nothing was shared.',
      open: 'Your wallet already has a connection request open. Answer it there, then try again.',
      failed: 'The wallet did not connect. Unlock it and try again.',
    }[s.note] ?? 'The page reads your address and network. Connecting does not send a transaction.',
    button: { label: 'Connect wallet', action: 'connect' },
  }),
  connecting: () => ({
    tone: 'busy', title: 'Waiting for your wallet', body: 'Approve the connection in your wallet.',
    button: off('Connecting…'),
  }),
  switching: () => ({
    tone: 'busy', title: 'Waiting for your wallet', body: 'Approve the switch to Sepolia in your wallet.',
    button: off('Switching…'),
  }),
  checking: (s) => ({
    tone: 'busy', title: s.claiming ? 'Checking again before sending' : 'Checking your address',
    body: 'Reading the contract through your wallet.', button: off('Checking…'),
  }),
  'wrong-network': (s) => ({
    tone: 'stop', title: 'Wrong network',
    body: {
      declined: 'You declined the switch. This collection is only on Sepolia.',
      failed: 'The wallet did not switch. Turn on Sepolia among its test networks, then try again.',
    }[s.note] ?? 'Your wallet is on another network. This collection is only on Sepolia.',
    button: { label: 'Switch to Sepolia', action: 'switchChain' },
  }),
  mismatch: (s) => ({
    tone: 'stop', title: 'This contract does not match the collection',
    body: `${s.detail === 'no code'
      ? 'There is no contract at the listed address.'
      : `Its answer to ${s.detail} is not the expected one.`} Claiming is off.`,
    button: recheck,
  }),
  'not-allowlisted': () => ({
    tone: 'stop', title: 'This address is not on the allowlist',
    body: 'Switch accounts in your wallet if you meant to use another address.', button: recheck,
  }),
  claimed: (s) => ({
    tone: 'done', title: 'This address has already claimed',
    body: s.replaced
      ? 'The claim is recorded under a different transaction from the one this page was following. See your wallet’s activity.'
      : 'Each address can claim once, even if it has since transferred its token.',
    button: recheck,
  }),
  exhausted: (s) => ({
    tone: 'stop', title: 'The one available claim is gone',
    body: 'This deployment allows one mint in total, and it has been made. Transferring the token does not open another.'
      + (s.allowed ? '' : ' This address is not on the allowlist either.'),
    button: recheck,
  }),
  'in-flight': () => ({
    tone: 'busy', title: 'This account has an unconfirmed transaction',
    body: 'It may be a claim you already sent. Wait for it to confirm, then check again.', button: recheck,
  }),
  'would-revert': (s) => ({
    tone: 'stop', title: 'The claim would fail',
    body: `${REVERTS[s.detail] ?? 'The contract rejected a test run of the claim.'} Nothing was sent.`,
    button: recheck,
  }),
  'no-gas': () => ({
    tone: 'stop', title: 'You can claim, but need Sepolia ETH for gas',
    body: 'The token is free. Add a little Sepolia test ETH to this address for the network fee, then check again.',
    button: recheck,
  }),
  eligible: () => ({
    tone: 'ready', title: 'You can claim one token',
    body: 'It is free. You pay only the Sepolia network fee, which your wallet shows before you confirm.',
    button: { label: 'Claim for free', action: 'claim' },
  }),
  signing: () => ({
    tone: 'busy', title: 'Confirm the claim in your wallet', body: 'The amount should be 0 ETH plus gas.',
    button: off('Waiting for your wallet…'),
  }),
  rejected: () => ({
    tone: 'ready', title: 'You rejected the claim', body: 'Nothing was sent. You can still claim.',
    button: { label: 'Claim for free', action: 'claim' },
  }),
  'send-failed': () => ({
    tone: 'stop', title: 'The wallet did not confirm sending',
    body: 'Look at your wallet’s activity to see whether a claim went out, then check again.', button: recheck,
  }),
  pending: (s) => ({
    tone: 'busy', title: s.slow ? 'Still waiting for confirmation' : 'Claim sent, waiting for confirmation',
    body: s.slow ? 'The network has not confirmed it yet. Do not send another.' : 'This usually takes less than a minute.',
    button: s.slow ? { label: 'Keep waiting', action: 'keepWatching' } : off('Confirming…'),
  }),
  reverted: () => ({
    tone: 'stop', title: 'The claim failed on the network',
    body: 'The transaction was reverted. No token was minted, and the gas was spent.', button: recheck,
  }),
  'no-mint': () => ({
    tone: 'stop', title: 'Confirmed, but no mint was found',
    body: 'The transaction succeeded without minting a PST token to this address. Open it on Etherscan to see what happened.',
    button: off('Claiming is off'),
  }),
  confirmed: (s) => ({
    tone: 'done', title: `Token ${s.tokenId} is yours`,
    body: {
      loading: 'The claim is confirmed. Reading the token’s metadata.',
      unavailable: 'The claim is confirmed. Its metadata could not be read just now.',
    }[s.metadata] ?? 'The claim is confirmed. This is the metadata stored in the token.',
    button: s.metadata === 'unavailable' ? { label: 'Read metadata', action: 'readMetadata' } : off('Claimed'),
  }),
  'read-error': () => ({
    tone: 'stop', title: 'Could not read the contract',
    body: 'Your wallet’s connection to Sepolia did not answer. Nothing was sent.', button: recheck,
  }),
};

const text = (value) => (typeof value === 'string' ? value : JSON.stringify(value) ?? 'missing');

function metadataRows(metadata) {
  if (!metadata || typeof metadata !== 'object') return [];
  const { words } = metadata;
  return [
    ['Name', text(metadata.name)],
    ['Tile', text(metadata.tile)],
    ['Tile ID', text(metadata.tile_id)],
    ['Words', Array.isArray(words) ? words.map(text).join(', ') || 'none' : text(words)],
    ['$PLACE', text(metadata.$PLACE)],
    ['Place value', text(metadata.place_value)],
    ['Holder', text(metadata.holder_address)],
    ['Bound key', metadata.bound_key === null ? 'none' : text(metadata.bound_key)],
  ];
}

export function describe(state, deployment) {
  const address = deployment.address ?? null;
  const facts = [];
  if (state.account) facts.push(['Your address', state.account]);
  if (state.chain) facts.push(['Your network', state.chain === CHAIN_ID ? 'Sepolia' : `Chain ${state.chain}`]);
  if (state.supply !== undefined) facts.push(['Minted', `${state.supply} of ${MAX_SUPPLY}`]);
  const links = [];
  if (state.tokenId !== undefined) {
    links.push({ label: `Token ${state.tokenId} on Etherscan`, href: `${EXPLORER}/nft/${address}/${state.tokenId}` });
  }
  if (state.hash) links.push({ label: 'Transaction on Etherscan', href: `${EXPLORER}/tx/${state.hash}` });
  if (address) links.push({ label: 'Contract on Etherscan', href: `${EXPLORER}/address/${address}` });
  return { ...VIEWS[state.kind](state), facts, links, metadata: metadataRows(state.metadata) };
}
