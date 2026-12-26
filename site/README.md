# P$T claim page

Static claim page for the Personal Superposition Token (`src/PST.sol:PST`) on Sepolia, chain 11155111.

**Unpublished.** The contract is not deployed, and this folder has not been added to IPFS. `deployment.json` holds `null` for the address, so the page says the collection is not deployed and keeps the wallet button off.

There is no build step and no package to install. Every resource uses a relative path, so the folder works under any gateway path.

## Fill in deployment.json

After the contract is deployed on Sepolia, copy the values from the deployment receipt.

| Field | Value |
| --- | --- |
| `chainId` | Leave at `11155111`. |
| `address` | Contract address from the receipt, as a string. |
| `deployTx` | Deployment transaction hash, as a string. |
| `deployBlock` | Deployment block, as a decimal number without quotes. |

Only `address` turns the wallet button on. The other two are a record for readers. The page rejects malformed values.

An address alone does not allow a claim. The page also needs contract code there, and `treasury()`, `merkleRoot()` and `MAX_SUPPLY()` must return the values in `js/config.js`.

## Check it

Run the tests from the repository root. They need Node 22.7 or later and no network.

```sh
node --test site/test/*.test.js
```

They also check `deployment.json`, so run them again after filling it in. They pass only when all three values are `null` or all three are filled.

To look at the page, serve the folder over HTTP. Opening `index.html` as a file does not work, because browsers block modules there.

```sh
python3 -m http.server --directory site 8000
```

## Add it to IPFS

Fill in `deployment.json` first. Any later change to a file gives the folder a new CID.

```sh
ipfs add --recursive --cid-version=1 site
```

The last line printed is the folder's CID. Open it through a gateway as `/ipfs/<CID>/` with the trailing slash, or as a subdomain. Pin it on a node or service that stays online.

## Files

- `index.html`, `style.css`, `icon.svg`: the page.
- `js/config.js`: fixed values and the `deployment.json` check.
- `js/codec.js`: encoding and decoding for the few calls the page makes.
- `js/claim.js`: the claim flow, as one state at a time.
- `js/view.js`: the text and button for each state.
- `js/app.js`: connects those to the page and the wallet.
- `abi/PST.json`: from `forge inspect src/PST.sol:PST abi --json`.
- `test/`: offline tests with a simulated wallet. The page never loads them.

## Limits

- All chain reads go through the visitor's wallet. Without a wallet the page cannot show how many tokens are minted.
- After a reload the page does not remember a pending claim. It sees the account's unconfirmed transaction and does not offer a second claim until that settles.
- The allowlist holds one address, so one mint is possible in total. A longer allowlist needs a new contract and a page that supplies proofs.
