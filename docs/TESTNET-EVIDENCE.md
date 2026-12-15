# Testnet evidence

This file records throwaway testnet transactions used to verify Unqueue's
classic-asset gate and contract interactions. Testnet assets, accounts and
proceeds are mocks; no secret keys belong in this repository.

## Evidence log

The live setup, lifecycle e2e and freeze/clawback spike below were run with
throwaway identities. To reproduce the spike, supply a deployed contract
address (`VAULT_CONTRACT_ID`), a closed funding epoch and the optional
identity/SAC variables documented in `scripts/spike.mjs`.

## Setup evidence (2026-12-15)

The first successful setup deployed the following mock assets and contracts:

- Vault: `CAZXJUMRO2ZHXQTQNUSXU3LM44XXHVNVUSRIFWBTJBOMOZF2XGRY5UWT`
- Book: `CAK6AUHI4OQIBSUDT7Z4M7R6BN5UGMPUHBMRC6QHXEGDAJPQOCFENX6J`
- RWA SAC: `CBDNV75P6BHYVAR34NYOKCAYLH5KUL6DYV3GNMLNV2YEBVTHW6EVEYNQ`
- USDC SAC: `CCVE3QCPRW2ANY5TAUAC46BECST6WBUPOQWCR5GOLBU7DJRGV3HLMNYA`

Deployment transaction hashes:

- Vault: `7a9a907e8fe3cbb6d4a0541cacf848fa17dd2188834bcbc61223df51937c0203` — [explorer](https://stellar.expert/explorer/testnet/tx/7a9a907e8fe3cbb6d4a0541cacf848fa17dd2188834bcbc61223df51937c0203)
- Book: `26f63d9c95fc18ea090da4363707b573d6334dca514485482211fc0f14421f4a` — [explorer](https://stellar.expert/explorer/testnet/tx/26f63d9c95fc18ea090da4363707b573d6334dca514485482211fc0f14421f4a)
- RWA vault authorization: `5f31734491463c7a9a374baf506c7fabef3294deb84eadc8d653cf907a4408b0` — [explorer](https://stellar.expert/explorer/testnet/tx/5f31734491463c7a9a374baf506c7fabef3294deb84eadc8d653cf907a4408b0)
- USDC book authorization: `02bbe4a2ed0ada470a6d713f8c9b96b099c6f5bb6979833e02a31479302228e7` — [explorer](https://stellar.expert/explorer/testnet/tx/02bbe4a2ed0ada470a6d713f8c9b96b099c6f5bb6979833e02a31479302228e7)
- Mock RWA minted to holder: `ca0a103040f38d34eb63f95d1e5a755c8f9eacbb392c1609d75b42780a1cbb7b` — [explorer](https://stellar.expert/explorer/testnet/tx/ca0a103040f38d34eb63f95d1e5a755c8f9eacbb392c1609d75b42780a1cbb7b)
- Mock USDC minted to agent: `671fb9a701ce719cfbf44b426a853d41505c3fea01dc31b4ae71f5a9ad7a39cb` — [explorer](https://stellar.expert/explorer/testnet/tx/671fb9a701ce719cfbf44b426a853d41505c3fea01dc31b4ae71f5a9ad7a39cb)
- Mock USDC minted to LP: `a718a2d90b5b2fa59cb5d7a9ca53650bb15eb163e4d3da9b60c143aafa654def` — [explorer](https://stellar.expert/explorer/testnet/tx/a718a2d90b5b2fa59cb5d7a9ca53650bb15eb163e4d3da9b60c143aafa654def)

## Disclosure

- Network: Stellar Testnet (`Test SDF Network ; September 2015`).
- Issuer, holder and redemption accounts are throwaway demo identities.
- The asset and USDC used by the demo are mocked classic assets, not real RWA or
  Circle USDC.

### E2E 2026-12-15T22:33:42.840Z
- Vault: `CAZXJUMRO2ZHXQTQNUSXU3LM44XXHVNVUSRIFWBTJBOMOZF2XGRY5UWT`; book: `CAK6AUHI4OQIBSUDT7Z4M7R6BN5UGMPUHBMRC6QHXEGDAJPQOCFENX6J`; receipt: `CDTOIC7BEMVMF25L7CV4YMB5XHFCIGGW5ICBEKODB67KWO4BF7WUWTW5`
- PASS open epoch — tx `4ec09c62db355de3052bd4f5872b6a8da2ed1e5c0d001f5a1192aa38feb8da8d` (https://stellar.expert/explorer/testnet/tx/4ec09c62db355de3052bd4f5872b6a8da2ed1e5c0d001f5a1192aa38feb8da8d)
- PASS holder deposits RWA — tx `851e514595ab8270d2a3ccf04aaad2088ee0670289396f22f7cc8fce8fc40067` (https://stellar.expert/explorer/testnet/tx/851e514595ab8270d2a3ccf04aaad2088ee0670289396f22f7cc8fce8fc40067)
- PASS register receipt — tx `009e7d77f314e9ca4cc0b40bae6a3e14a282eccc57552a2be7ac7b1f5161819b` (https://stellar.expert/explorer/testnet/tx/009e7d77f314e9ca4cc0b40bae6a3e14a282eccc57552a2be7ac7b1f5161819b)
- PASS LP posts 90% bid — tx `a9a2ddae9d9a8e1107d41eaeb593f1f05a07bad7d1a8637577e12c6eed0fd1be` (https://stellar.expert/explorer/testnet/tx/a9a2ddae9d9a8e1107d41eaeb593f1f05a07bad7d1a8637577e12c6eed0fd1be)
- PASS holder fills bid — tx `a22d015dcaf6a4b3f302554c778f0a751f294f72791ff2457e915a34adaec9e0` (https://stellar.expert/explorer/testnet/tx/a22d015dcaf6a4b3f302554c778f0a751f294f72791ff2457e915a34adaec9e0)
- PASS close epoch — tx `009980471cba4a0566d03d7d336439f3073acee06f3949d2575232773cdf5558` (https://stellar.expert/explorer/testnet/tx/009980471cba4a0566d03d7d336439f3073acee06f3949d2575232773cdf5558)
- PASS attest NAV 1.00 — tx `81e9be3212c58889885adeed0c23ba2ba29293d7e106ea626718fcce60f9776f` (https://stellar.expert/explorer/testnet/tx/81e9be3212c58889885adeed0c23ba2ba29293d7e106ea626718fcce60f9776f)
- PASS fund epoch with actual proceeds — tx `bc8fb40e8cf387f8ed9c8f0b228b99447f3535ad44564467b4a20c39bca72b9c` (https://stellar.expert/explorer/testnet/tx/bc8fb40e8cf387f8ed9c8f0b228b99447f3535ad44564467b4a20c39bca72b9c)
- PASS holder claims — tx `82cd2f6f8dfae6548492a57078f13f7bb7ec8f51878aa3783afa7bc46ba56acb` (https://stellar.expert/explorer/testnet/tx/82cd2f6f8dfae6548492a57078f13f7bb7ec8f51878aa3783afa7bc46ba56acb)
- PASS LP claims — tx `12b3e8e15a886acacb80afc5157bfb713aa06e41c7799e01daa09b2f4029ec87` (https://stellar.expert/explorer/testnet/tx/12b3e8e15a886acacb80afc5157bfb713aa06e41c7799e01daa09b2f4029ec87)

### Spike 2026-12-15T22:37:20.472Z
- Asset: `UNQRWA:GDRCHU2PAGXYAUWF4I7JSVDDMSYOMFZMTUEHF3BXWYU2KGTT6LME2K4U`
- SAC: `CBDNV75P6BHYVAR34NYOKCAYLH5KUL6DYV3GNMLNV2YEBVTHW6EVEYNQ`
- Vault contract: `CAZXJUMRO2ZHXQTQNUSXU3LM44XXHVNVUSRIFWBTJBOMOZF2XGRY5UWT`
- Issuer: `GDRCHU2PAGXYAUWF4I7JSVDDMSYOMFZMTUEHF3BXWYU2KGTT6LME2K4U`; holder: `GCD5JVBMTBGY5CBV4ND3VMWIRXJDZVHXJQ5OJSUAXJ34RH66PG2CKIVF`
- PASS set AUTH_REQUIRED + AUTH_REVOCABLE + AUTH_CLAWBACK_ENABLED — tx `650cbff778ef4458449ae435dba085ae44629b1b296466c3d1f43a30908e0362` (https://stellar.expert/explorer/testnet/tx/650cbff778ef4458449ae435dba085ae44629b1b296466c3d1f43a30908e0362)
- PASS holder creates trustline — tx `be7f8d28b24ed58b801bd71ac23d3736bba6d711e24f004e7479e0c104ec6051` (https://stellar.expert/explorer/testnet/tx/be7f8d28b24ed58b801bd71ac23d3736bba6d711e24f004e7479e0c104ec6051)
- PASS issuer authorizes holder trustline — tx `569ce6faa8b4b5c9fdf4571a6192ef4124e85f647ab89ee26979bdb5689a72f7` (https://stellar.expert/explorer/testnet/tx/569ce6faa8b4b5c9fdf4571a6192ef4124e85f647ab89ee26979bdb5689a72f7)
- PASS issuer authorizes vault contract — tx `00d241ac20451c4fea7cdee8791a0b669456a0bb0c4dd24277537ab29481ede1` (https://stellar.expert/explorer/testnet/tx/00d241ac20451c4fea7cdee8791a0b669456a0bb0c4dd24277537ab29481ede1)
- PASS read vault authorization=true
- PASS issuer mints holder balance — tx `62da0724e95034fbee497f6e9dfe65931f4a41f5167159a311cb644823b9c567` (https://stellar.expert/explorer/testnet/tx/62da0724e95034fbee497f6e9dfe65931f4a41f5167159a311cb644823b9c567)
- PASS holder transfers asset into vault — tx `2c0a515c10a31f6a5f8988d0a6535f6b982f985e228ff321d0b04790e3dfcb91` (https://stellar.expert/explorer/testnet/tx/2c0a515c10a31f6a5f8988d0a6535f6b982f985e228ff321d0b04790e3dfcb91)
- PASS read vault balance
- PASS issuer freezes vault authorization — tx `78514db897a2f94e94eb81e6aac9f486bc71cd002bf05e3e5abfe0cc1aba1b79` (https://stellar.expert/explorer/testnet/tx/78514db897a2f94e94eb81e6aac9f486bc71cd002bf05e3e5abfe0cc1aba1b79)
- PASS read vault authorization=false
- PASS frozen vault funding fails
- PASS issuer re-authorizes vault — tx `98b4b8808e2243d9de5937eef15ee34efe82df7894d08e966eaf82956f097296` (https://stellar.expert/explorer/testnet/tx/98b4b8808e2243d9de5937eef15ee34efe82df7894d08e966eaf82956f097296)
- PASS issuer claws back vault balance — tx `882429fac125a056fde111a5161a6d9cc89c7b56406b582d0274fefc7b33b4db` (https://stellar.expert/explorer/testnet/tx/882429fac125a056fde111a5161a6d9cc89c7b56406b582d0274fefc7b33b4db)
- PASS read vault balance after clawback
