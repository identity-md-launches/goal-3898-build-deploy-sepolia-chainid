// The small part of the ABI this page needs. site/test/static.test.js derives
// every selector and the event topic again from abi/PST.json.
export const SELECTORS = {
  treasury: '0x61d027b3',
  merkleRoot: '0x2eb4a7ab',
  MAX_SUPPLY: '0x32cb6b0c',
  totalSupply: '0x18160ddd',
  claimed: '0xc884ef83',
  isAllowed: '0x8f4b3c02',
  claim: '0xb391c508',
  tokenURI: '0xc87b56dd',
};

export const ERRORS = {
  '0x646cf558': 'AlreadyClaimed',
  '0x09bde339': 'InvalidProof',
  '0x52df9fe5': 'SoldOut',
  '0x64a0ae92': 'ERC721InvalidReceiver',
};

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO_WORD = '0'.repeat(64);

const word = (value) => BigInt(value).toString(16).padStart(64, '0');

export const encode = {
  read: (name) => SELECTORS[name],
  claimed: (account) => SELECTORS.claimed + word(account),
  isAllowed: (account) => SELECTORS.isAllowed + word(account) + word(0x40) + word(0),
  claim: () => SELECTORS.claim + word(0x20) + word(0),
  tokenURI: (id) => SELECTORS.tokenURI + word(id),
};

// Thrown when a contract answers with something PST never would.
export class BadAnswer extends Error {}

function oneWord(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hex)) throw new BadAnswer('Not a single word');
  return hex.slice(2).toLowerCase();
}

export const decode = {
  uint: (hex) => BigInt('0x' + oneWord(hex)),
  bytes32: (hex) => '0x' + oneWord(hex),
  address(hex) {
    const w = oneWord(hex);
    if (!w.startsWith('0'.repeat(24))) throw new BadAnswer('Not an address');
    return '0x' + w.slice(24);
  },
  bool(hex) {
    const n = BigInt('0x' + oneWord(hex));
    if (n > 1n) throw new BadAnswer('Not a boolean');
    return n === 1n;
  },
  string(hex) {
    if (typeof hex !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(hex)) throw new BadAnswer('Not bytes');
    const body = hex.slice(2);
    const at = (offset) => {
      const part = body.slice(offset * 2, offset * 2 + 64);
      if (part.length !== 64) throw new BadAnswer('String cut short');
      return Number(BigInt('0x' + part));
    };
    const start = at(0);
    const length = at(start);
    const data = body.slice((start + 32) * 2, (start + 32 + length) * 2);
    if (data.length !== length * 2) throw new BadAnswer('String cut short');
    const bytes = Uint8Array.from(data.match(/../g) ?? [], (pair) => parseInt(pair, 16));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  },
};

// The ID in PST's own Transfer from the zero address to the claimant, or null.
export function mintedTokenId(receipt, contract, claimant) {
  for (const log of receipt.logs ?? []) {
    const topics = log.topics ?? [];
    if (
      log.address?.toLowerCase() === contract.toLowerCase() &&
      topics.length === 4 &&
      topics[0].toLowerCase() === TRANSFER_TOPIC &&
      topics[1].slice(2) === ZERO_WORD &&
      topics[2].slice(2).toLowerCase() === word(claimant)
    ) {
      return BigInt(topics[3]);
    }
  }
  return null;
}

export function parseTokenURI(uri) {
  const prefix = 'data:application/json;base64,';
  if (!uri.startsWith(prefix)) throw new BadAnswer('Unexpected tokenURI');
  const bytes = Uint8Array.from(atob(uri.slice(prefix.length)), (c) => c.charCodeAt(0));
  const json = JSON.parse(new TextDecoder().decode(bytes));
  if (json === null || typeof json !== 'object' || Array.isArray(json)) throw new BadAnswer('Unexpected metadata');
  return json;
}

// Wallets nest the node's error at different depths.
function errorChain(error) {
  const chain = [];
  let e = error;
  while (e && typeof e === 'object' && chain.length < 5) {
    chain.push(e);
    e = e.originalError ?? e.cause ?? e.error ?? (typeof e.data === 'object' ? e.data : null);
  }
  return chain;
}

export function revertName(error) {
  for (const e of errorChain(error)) {
    const data = typeof e.data === 'string' ? e.data : '';
    const name = ERRORS[data.slice(0, 10).toLowerCase()];
    if (name) return name;
  }
  return null;
}

export const isRevert = (error) =>
  revertName(error) !== null || errorChain(error).some((e) => e.code === 3 || /revert/i.test(e.message ?? ''));

export const isUserRejection = (error) =>
  errorChain(error).some((e) => e.code === 4001 || e.code === 'ACTION_REJECTED');

export const isNoFunds = (error) => errorChain(error).some((e) => /insufficient funds/i.test(e.message ?? ''));
