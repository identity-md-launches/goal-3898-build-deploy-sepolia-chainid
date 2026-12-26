// Fixed by the collection. The page refuses a contract that reports anything else.
export const CHAIN_ID = 11155111;
export const CHAIN_HEX = '0xaa36a7';
export const TREASURY = '0x4e0fA57Bde726079356537E2F34d671E9F41ADbc';
export const MERKLE_ROOT = '0x2d28386345be0603e2ca44176202d283b31533202b8070b80db670540dea8bb8';
export const MAX_SUPPLY = 28n;
export const EXPLORER = 'https://sepolia.etherscan.io';

// Only used when the wallet cannot estimate. A claim measured under 120,000 gas in forge.
export const FALLBACK_GAS = 150000n;

// Checks deployment.json. An address of null means the collection is not deployed.
export function parseDeployment(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'deployment.json is not a JSON object.' };
  }
  if (raw.chainId !== CHAIN_ID) {
    return { error: `deployment.json must hold chainId ${CHAIN_ID}.` };
  }
  if (raw.address === null) return { address: null, deployTx: null, deployBlock: null };
  if (typeof raw.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(raw.address) || /^0x0{40}$/.test(raw.address)) {
    return { error: 'The address in deployment.json is not a contract address.' };
  }
  const deployTx = raw.deployTx ?? null;
  if (deployTx !== null && !/^0x[0-9a-fA-F]{64}$/.test(deployTx)) {
    return { error: 'The deployTx in deployment.json is not a transaction hash.' };
  }
  const deployBlock = raw.deployBlock ?? null;
  if (deployBlock !== null && !(Number.isSafeInteger(deployBlock) && deployBlock > 0)) {
    return { error: 'The deployBlock in deployment.json is not a block number.' };
  }
  return { address: raw.address, deployTx, deployBlock };
}
