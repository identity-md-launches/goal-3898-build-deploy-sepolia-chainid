# Deploying PST on Sepolia

**The collection is not deployed.** Release 3899 was parked before deployment, so there is no contract address, no deployment transaction and no published claim page. This guide is for an operator who deploys later, with a signer of their own choosing. Nothing here was sent to Sepolia, and the guide contains no address or transaction hash of a deployment because none exists.

Sepolia (chain ID 11155111) only. The constructor reverts with `WrongChain()` (`0x10dfc033`) on every other chain, so a deployment anywhere else fails at creation. Mainnet is out of scope until it is ordered explicitly, and would need a source change.

## What is deployed

One contract, `src/PST.sol:PST`, with no constructor arguments and no value. It has no owner, admin, proxy or pause, so the deploying account gets no role, token or allowlist place. Any funded Sepolia account can deploy it. It does not have to be the treasury.

| Fixed in the source | Value |
| --- | --- |
| Treasury and ERC-2981 royalty receiver | `0x4e0fA57Bde726079356537E2F34d671E9F41ADbc` |
| Allowlist root | `0x2d28386345be0603e2ca44176202d283b31533202b8070b80db670540dea8bb8` |
| Leaf and proof | The root is the single leaf `keccak256` of the packed 20-byte treasury address. The proof is `[]`. |
| Cap | 28 |
| Royalty | `salePrice / 50`, to the treasury. No fee on a transfer or on the claim. |

## Bytecode to expect

Built with solc 0.8.26, EVM version cancun, optimizer on at 200 runs, `bytecode_hash = "none"` and `cbor_metadata = false`, as `foundry.toml` sets them, with forge 1.9.0.

| Bytecode | Size | keccak256 |
| --- | --- | --- |
| Creation (the deployment transaction's input) | 7,719 bytes | `0xa67c0892fc850a926c7c8a56dbce53d48ec8cdf41ec6d0cd3bac61a3bc1922ee` |
| Runtime as built (`forge inspect src/PST.sol:PST deployedBytecode`, immutable slots zero) | 7,104 bytes | `0xe04d4f5dec062f8790d9720dd27fd515ee1f16c789273c0f20b1ad88610bea90` |
| Runtime as deployed (treasury and root written into the immutable slots) | 7,104 bytes | `0x9f45a92f67522650642093662f465ac25454d99b82fe333947467e02e299d9d9` |

The code at the deployed address matches the third row, not the second: the constructor writes the treasury and the root into four 32-byte slots of the runtime. Reproduce the first two before deploying:

```sh
forge build --offline --sizes
cast keccak "$(forge inspect src/PST.sol:PST bytecode)"
cast keccak "$(forge inspect src/PST.sol:PST deployedBytecode)"
```

If either hash differs, the source, compiler or settings differ from this guide. Stop and find out why.

## Deploy

The RPC URL and the signer are yours to supply. Neither is written in this file, and neither should be committed anywhere.

```sh
export RPC_URL=...        # your Sepolia endpoint
SIGNER=(...)              # your forge signer options, see below

cast chain-id --rpc-url "$RPC_URL"     # must print 11155111 before you continue

forge create src/PST.sol:PST --rpc-url "$RPC_URL" --broadcast "${SIGNER[@]}"
```

`SIGNER` holds whichever wallet options of `forge create` you use: an encrypted keystore (`--account <name>`), a hardware wallet (`--ledger` or `--trezor`), or another option from `forge create --help`. Prefer one that keeps the key out of the shell history and the process list. Without `--broadcast`, forge only simulates.

forge prints `Deployer:`, `Deployed to:` and `Transaction hash:`. Keep the last two:

```sh
export PST=...            # the "Deployed to" address
export TX=...             # the "Transaction hash"
```

## Checks after deployment

Run every check. Each line gives the command and what it must print. Any other answer means the deployment is not the one this guide describes: do not publish its address.

```sh
T=0x4e0fA57Bde726079356537E2F34d671E9F41ADbc
MAX=$(cast max-uint)      # 2^256 - 1
```

| # | Command | Expected |
| --- | --- | --- |
| 1 | `cast chain-id --rpc-url "$RPC_URL"` | `11155111` |
| 2 | `cast receipt "$TX" status --rpc-url "$RPC_URL"` | Status 1. cast 1.9.0 prints `true`, other versions print `1 (success)`. |
| 3 | `cast receipt "$TX" contractAddress --rpc-url "$RPC_URL"` | The value of `$PST` |
| 4 | `cast keccak "$(cast tx "$TX" input --rpc-url "$RPC_URL")"` | `0xa67c0892fc850a926c7c8a56dbce53d48ec8cdf41ec6d0cd3bac61a3bc1922ee` |
| 5 | `cast codesize "$PST" --rpc-url "$RPC_URL"` | `7104` |
| 6 | `cast keccak "$(cast code "$PST" --rpc-url "$RPC_URL")"` | `0x9f45a92f67522650642093662f465ac25454d99b82fe333947467e02e299d9d9` |
| 7 | `cast call "$PST" "name()(string)" --rpc-url "$RPC_URL"` | `"Personal Superposition Token (P$T)"` |
| 8 | `cast call "$PST" "symbol()(string)" --rpc-url "$RPC_URL"` | `"PST"` |
| 9 | `cast call "$PST" "treasury()(address)" --rpc-url "$RPC_URL"` | `0x4e0fA57Bde726079356537E2F34d671E9F41ADbc` |
| 10 | `cast call "$PST" "merkleRoot()(bytes32)" --rpc-url "$RPC_URL"` | `0x2d28386345be0603e2ca44176202d283b31533202b8070b80db670540dea8bb8` |
| 11 | `cast call "$PST" "MAX_SUPPLY()(uint256)" --rpc-url "$RPC_URL"` | `28` |
| 12 | `cast call "$PST" "totalSupply()(uint256)" --rpc-url "$RPC_URL"` | `0` |
| 13 | `cast call "$PST" "supportsInterface(bytes4)(bool)" 0x80ac58cd --rpc-url "$RPC_URL"` | `true` (ERC-721) |
| 14 | `cast call "$PST" "supportsInterface(bytes4)(bool)" 0x5b5e139f --rpc-url "$RPC_URL"` | `true` (ERC-721 metadata) |
| 15 | `cast call "$PST" "supportsInterface(bytes4)(bool)" 0x2a55205a --rpc-url "$RPC_URL"` | `true` (ERC-2981) |
| 16 | `cast call "$PST" "supportsInterface(bytes4)(bool)" 0x49064906 --rpc-url "$RPC_URL"` | `true` (ERC-4906) |
| 17 | `cast call "$PST" "royaltyInfo(uint256,uint256)(address,uint256)" 1 "$MAX" --rpc-url "$RPC_URL"` | Two lines: `0x4e0fA57Bde726079356537E2F34d671E9F41ADbc`, then `2315841784746323908471419700173758157065399693312811280789151680158262592798 [2.315e75]` |
| 18 | `cast call "$PST" "isAllowed(address,bytes32[])(bool)" "$T" "[]" --rpc-url "$RPC_URL"` | `true` |
| 19 | `cast call "$PST" "claimed(address)(bool)" "$T" --rpc-url "$RPC_URL"` | `false` |

Notes on the expected answers:

- Check 5 failing with `0` means there is no code at the address: the wrong address, the wrong network, or a transaction that is not yet mined.
- Check 17 passes the largest possible price. The second number is `(2^256 - 1) / 50` rounded down, `0x051eb851eb851eb851eb851eb851eb851eb851eb851eb851eb851eb851eb851eb85` in hex. The call must not revert.
- Check 12 at `0` and check 19 at `false` hold only while nobody has claimed. They are the state straight after deployment.
- The root can be recomputed offline: `cast keccak 0x4e0fa57bde726079356537e2f34d671e9f41adbc` prints the value in check 10.

The reads in checks 5 to 19 were rehearsed with these exact commands against a local development node set to chain ID 11155111, and printed the answers above. That rehearsal is not a deployment and its address means nothing on Sepolia.

## Fields for `site/deployment.json`

The claim page in [`site/`](../site/) reads the deployment from `site/deployment.json`. After all checks pass, copy these values in. Use the key names that file already has. If it names a field differently from the left column, the file wins.

| Field | Value | Source |
| --- | --- | --- |
| Chain ID | `11155111` | Check 1 |
| Contract address | `$PST` | `Deployed to` from forge, confirmed by check 3 |
| Deployment transaction hash | `$TX` | `Transaction hash` from forge, confirmed by check 2 |
| Deployment block | `cast receipt "$TX" blockNumber --rpc-url "$RPC_URL"` | The receipt |
| Treasury | `0x4e0fA57Bde726079356537E2F34d671E9F41ADbc` | Check 9 |
| Allowlist root | `0x2d28386345be0603e2ca44176202d283b31533202b8070b80db670540dea8bb8` | Check 10 |

Copy the address and the hash from the command output, never by hand and never from an example. Do not put the RPC URL in that file if it carries an API key: the site is public. Until the file holds a real address and hash, the page has to keep saying that the collection is not deployed.

## Warnings

1. **The treasury needs Sepolia ETH for gas.** The claim is free, but the claimant pays gas, and the only account this root admits is the treasury `0x4e0fA57Bde726079356537E2F34d671E9F41ADbc`. Check with `cast balance "$T" --rpc-url "$RPC_URL"`. With a zero balance the account is eligible but cannot send `claim([])`.
2. **A claiming account that runs code must accept ERC-721 safe transfers.** The claim mints with `_safeMint`. If the treasury is a wallet contract, or an account with an EIP-7702 delegation, that code must return the `onERC721Received` selector. Otherwise the claim reverts with `ERC721InvalidReceiver` and nothing is recorded. An account with no code needs nothing.
3. **The one claim this root allows is never spent as a test.** The root admits one address, once, and there is no root setter and no admin. A claim made to try things out mints ID 1 and uses up the only claim this deployment will ever accept. Verify with the read calls above, which change nothing. Do not send `claim` from the treasury until the treasury's holder means to take the token. To exercise a claim end to end, use the test suite (`forge test --offline`), which runs it on a local chain.

## ABI

[`docs/abi/PST.json`](abi/PST.json) is the ABI for the site and for any other client: 21 functions, 5 events, 13 errors and the no-argument constructor. It is the output of `forge inspect src/PST.sol:PST abi --json`.
