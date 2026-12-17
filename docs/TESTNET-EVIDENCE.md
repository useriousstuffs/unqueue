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

### Adversarial scenarios 2026-12-15T23:03:19.838Z
- Vault: `CAZXJUMRO2ZHXQTQNUSXU3LM44XXHVNVUSRIFWBTJBOMOZF2XGRY5UWT`; RWA SAC: `CBDNV75P6BHYVAR34NYOKCAYLH5KUL6DYV3GNMLNV2YEBVTHW6EVEYNQ`; USDC SAC: `CCVE3QCPRW2ANY5TAUAC46BECST6WBUPOQWCR5GOLBU7DJRGV3HLMNYA`
- Closed rejection fixture: epoch `8`; zero epoch: `10`; second epoch: `11`
- PASS pause vault — tx `3c574f26516c78b1f248f9702217d7deb3ad2f1680f86f7d80d5ca60cc37f8bb` (https://stellar.expert/explorer/testnet/tx/3c574f26516c78b1f248f9702217d7deb3ad2f1680f86f7d80d5ca60cc37f8bb)
- PASS paused open_epoch rejected — expected Contract #12
- PASS unpause vault — tx `5fc300829b3338b3dd6e9e31b2698ab114f6e9a7cd9f3c7f0fb6f96ad15c7f29` (https://stellar.expert/explorer/testnet/tx/5fc300829b3338b3dd6e9e31b2698ab114f6e9a7cd9f3c7f0fb6f96ad15c7f29)
- PASS set one-second NAV age — tx `c467d290d62263b99383db56fa69e33d5441c984826e272685048c7d9c432a17` (https://stellar.expert/explorer/testnet/tx/c467d290d62263b99383db56fa69e33d5441c984826e272685048c7d9c432a17)
- PASS stale NAV funding rejected — expected Contract #16
- PASS restore NAV age limit — tx `2bb0d7aea8b2894c4bf65623fe8baa0b2b62e729185fac703de392bb94b3c249` (https://stellar.expert/explorer/testnet/tx/2bb0d7aea8b2894c4bf65623fe8baa0b2b62e729185fac703de392bb94b3c249)
- PASS claw back unfunded RWA for shortfall test — tx `f8da53daeb1a64dc1dbec730fc31814deaf39c69b39869297f47444f52d28a72` (https://stellar.expert/explorer/testnet/tx/f8da53daeb1a64dc1dbec730fc31814deaf39c69b39869297f47444f52d28a72)
- PASS RWA shortfall blocks open_epoch — expected Contract #13
- PASS mint RWA to restore shortfall — tx `14b36dd553ae080bca00f4f476e1f93bb4f39488d1e685734976d796dcb2a81f` (https://stellar.expert/explorer/testnet/tx/14b36dd553ae080bca00f4f476e1f93bb4f39488d1e685734976d796dcb2a81f)
- PASS restore vault RWA balance — tx `eaed207194081ff2cc8451f42776550399c0a2b92569deedd90e7aba51af209c` (https://stellar.expert/explorer/testnet/tx/eaed207194081ff2cc8451f42776550399c0a2b92569deedd90e7aba51af209c)
- PASS freeze vault authorization — tx `442308c3e2aa8519afe833ca261327a86b24687517758d87b7378dbd044b1099` (https://stellar.expert/explorer/testnet/tx/442308c3e2aa8519afe833ca261327a86b24687517758d87b7378dbd044b1099)
- PASS frozen vault funding rejected — expected Contract #14
- PASS restore vault authorization — tx `a2fd8d543e40b50803f1e0155fd547931dada103f1947f3acce645267c4090d7` (https://stellar.expert/explorer/testnet/tx/a2fd8d543e40b50803f1e0155fd547931dada103f1947f3acce645267c4090d7)
- PASS open zero-unit epoch — tx `310393373fb0b08b65c497cc4ab4f3a67b7b2b051c6b065b629206a6c8639672` (https://stellar.expert/explorer/testnet/tx/310393373fb0b08b65c497cc4ab4f3a67b7b2b051c6b065b629206a6c8639672)
- PASS close zero-unit epoch — tx `c1a344caf6f1c373df3dd1dfe82ad0cd46a74f963f63481e83af4c0548c902fa` (https://stellar.expert/explorer/testnet/tx/c1a344caf6f1c373df3dd1dfe82ad0cd46a74f963f63481e83af4c0548c902fa)
- PASS zero-unit epoch settled immediately
- PASS open independent second epoch — tx `c714efa2b5214c435d51eeb372e29d6562ba4f674554e6c366fcf943bbb67afb` (https://stellar.expert/explorer/testnet/tx/c714efa2b5214c435d51eeb372e29d6562ba4f674554e6c366fcf943bbb67afb)
- PASS deposit into independent second epoch — tx `46842255f4d7e150b86bd7e14e2d4a910ee7994d3a134141f052252ed7944568` (https://stellar.expert/explorer/testnet/tx/46842255f4d7e150b86bd7e14e2d4a910ee7994d3a134141f052252ed7944568)
- PASS second epoch has independent receipt
- PASS close independent second epoch — tx `cef0c57b06f5605f151ce08323eac934858a97455398bade26da2968efb25c6a` (https://stellar.expert/explorer/testnet/tx/cef0c57b06f5605f151ce08323eac934858a97455398bade26da2968efb25c6a)
- PASS refresh NAV for second epoch — tx `a75756f75dd68c38b5a84c2d21d99505f6b8d646f2ac782569656f01ae03f552` (https://stellar.expert/explorer/testnet/tx/a75756f75dd68c38b5a84c2d21d99505f6b8d646f2ac782569656f01ae03f552)
- PASS fund independent second epoch — tx `551c7572fe356683676a0bc79b803fba7c22685afc0f5f346917c1a93bd6b22f` (https://stellar.expert/explorer/testnet/tx/551c7572fe356683676a0bc79b803fba7c22685afc0f5f346917c1a93bd6b22f)
- PASS claim independent second epoch — tx `325591e07a47d01b58607c5e48e8c1b4ab31c853a41add97ad54490a3e2449dc` (https://stellar.expert/explorer/testnet/tx/325591e07a47d01b58607c5e48e8c1b4ab31c853a41add97ad54490a3e2449dc)
- PASS independent second epoch settled

### Setup 2026-12-15T23:42:28.764Z
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`
- Book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- RWA SAC: `CC5LI2X3YYUUSDD6GJENJX6VOIUQUY22RX4I5PTGGG4T6V2JLX7HKYJV`; USDC SAC: `CCSYM3DKOUWVHYWQJP6SZHQT3CWBNB6ZQ2UULBFBX5EVTDWIBROOC225`
- RWA issuer access flags: tx `88a6f440671b626a5bd5e8750cdb77182e08d1ee53b54635c9397d218afcbe7f` (https://stellar.expert/explorer/testnet/tx/88a6f440671b626a5bd5e8750cdb77182e08d1ee53b54635c9397d218afcbe7f)
- USDC issuer access flags: tx `aed0681831c8e38977be2debb5ae42489a4ddddedd5faf953a767ea53c5414f5` (https://stellar.expert/explorer/testnet/tx/aed0681831c8e38977be2debb5ae42489a4ddddedd5faf953a767ea53c5414f5)
- RWA trustline unqueue-demo-holder: tx `31b527a91ae8fdafba43712070f0db8327e4fce572f34b57f38c1946c8ec750d` (https://stellar.expert/explorer/testnet/tx/31b527a91ae8fdafba43712070f0db8327e4fce572f34b57f38c1946c8ec750d)
- authorize RWA trustline unqueue-demo-holder: tx `eb6a1c5ac8835b3458957d8fa32d53eb37cb0ce2c2333f873335644df5a8ece0` (https://stellar.expert/explorer/testnet/tx/eb6a1c5ac8835b3458957d8fa32d53eb37cb0ce2c2333f873335644df5a8ece0)
- RWA trustline unqueue-demo-redemption: tx `5edcb12b8d95c289c49d7b9d812bfdd1e03b689883911d71f645746ad94da316` (https://stellar.expert/explorer/testnet/tx/5edcb12b8d95c289c49d7b9d812bfdd1e03b689883911d71f645746ad94da316)
- authorize RWA trustline unqueue-demo-redemption: tx `a8b072e1f3b2df79407ac7dc4f05e74f2083cf2290f8c2603268042417b7f903` (https://stellar.expert/explorer/testnet/tx/a8b072e1f3b2df79407ac7dc4f05e74f2083cf2290f8c2603268042417b7f903)
- USDC trustline unqueue-demo-agent: tx `20bdfa74a695859d1cfc6641c839c744a929ad78e4259731c3f006460b117d46` (https://stellar.expert/explorer/testnet/tx/20bdfa74a695859d1cfc6641c839c744a929ad78e4259731c3f006460b117d46)
- authorize USDC trustline unqueue-demo-agent: tx `8cf9f38bf17a71a182cd64a2387af72ed6e548b4393b90f4b6764f63c2ae74b7` (https://stellar.expert/explorer/testnet/tx/8cf9f38bf17a71a182cd64a2387af72ed6e548b4393b90f4b6764f63c2ae74b7)
- USDC trustline unqueue-demo-lp: tx `b6a98cde0fd6f9fae31aaf59f74e9d8d8807901fbc98676f6f0ab6694d2d71a1` (https://stellar.expert/explorer/testnet/tx/b6a98cde0fd6f9fae31aaf59f74e9d8d8807901fbc98676f6f0ab6694d2d71a1)
- authorize USDC trustline unqueue-demo-lp: tx `efc854bebf4c810a078992055c27045b20f90048fe8961e8fb0632144c09549e` (https://stellar.expert/explorer/testnet/tx/efc854bebf4c810a078992055c27045b20f90048fe8961e8fb0632144c09549e)
- USDC trustline unqueue-demo-holder: tx `4e741efc9c8947808e7b1fd72bf85f22ab162231307549b015d950585959f3bc` (https://stellar.expert/explorer/testnet/tx/4e741efc9c8947808e7b1fd72bf85f22ab162231307549b015d950585959f3bc)
- authorize USDC trustline unqueue-demo-holder: tx `2aaee054c00c0c7fc9f15cc5af15f3f7cae2961809054baa7509c9402f4da4f1` (https://stellar.expert/explorer/testnet/tx/2aaee054c00c0c7fc9f15cc5af15f3f7cae2961809054baa7509c9402f4da4f1)
- vault deployment: tx `5a29d112c765ded7360fef0d8378d6ecc4bc654f3bd396affd10536bd0b76221` (https://stellar.expert/explorer/testnet/tx/5a29d112c765ded7360fef0d8378d6ecc4bc654f3bd396affd10536bd0b76221)
- book deployment: tx `b509a0cbf2c306d2af4cefa6700a8fbdeabe46525ab25daa98499e36e2cc0810` (https://stellar.expert/explorer/testnet/tx/b509a0cbf2c306d2af4cefa6700a8fbdeabe46525ab25daa98499e36e2cc0810)
- authorize RWA vault: tx `c67f31e1012960e9e2f52f75c6261951a2bfc0ced5f2da0da59290aa60a86840` (https://stellar.expert/explorer/testnet/tx/c67f31e1012960e9e2f52f75c6261951a2bfc0ced5f2da0da59290aa60a86840)
- authorize USDC book: tx `5ca11e66e42847bde5ca190876abd62e5f94ff251d28400e6d95757d56961c90` (https://stellar.expert/explorer/testnet/tx/5ca11e66e42847bde5ca190876abd62e5f94ff251d28400e6d95757d56961c90)
- authorize USDC vault: tx `0a2790cb96bf83b806524d2cd9b4dc66524cf1a126782bd66dd0c85dea0d6cdc` (https://stellar.expert/explorer/testnet/tx/0a2790cb96bf83b806524d2cd9b4dc66524cf1a126782bd66dd0c85dea0d6cdc)
- mint mock RWA to holder: tx `704ee996d39efcd891d005c8ed8e06cb70758a54d614794aefc8e328df1b48a0` (https://stellar.expert/explorer/testnet/tx/704ee996d39efcd891d005c8ed8e06cb70758a54d614794aefc8e328df1b48a0)
- mint mock USDC to agent: tx `58a6368f124308da72afeb43f4a3ba659105f6b20081ca71fc55e7a5261ac8b8` (https://stellar.expert/explorer/testnet/tx/58a6368f124308da72afeb43f4a3ba659105f6b20081ca71fc55e7a5261ac8b8)
- mint mock USDC to LP: tx `5a1985f9d68fad83796e9b9a78058e28016b7d4316bc8cab6d1dfe00cc184a30` (https://stellar.expert/explorer/testnet/tx/5a1985f9d68fad83796e9b9a78058e28016b7d4316bc8cab6d1dfe00cc184a30)

### E2E 2026-12-15T23:44:28.898Z
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`; receipt: `CC3TPMKQNJH62OMSWBFB52KHOPIEAGBHNMLGALB236NLJYGPMO77D3XG`
- PASS open epoch — tx `415c57e053c391af85d1fe9446536f0b73652e165401b081b0ed17c04bd86100` (https://stellar.expert/explorer/testnet/tx/415c57e053c391af85d1fe9446536f0b73652e165401b081b0ed17c04bd86100)
- PASS holder deposits RWA — tx `18683173d2b43057fa8c0e66c493c16c6fb17b26c7319148713ac960abaec44b` (https://stellar.expert/explorer/testnet/tx/18683173d2b43057fa8c0e66c493c16c6fb17b26c7319148713ac960abaec44b)
- PASS register receipt — tx `57f267629b0445f5d9d5096dff676ebb03dbc440272fdf4a1ae3aaf91d648694` (https://stellar.expert/explorer/testnet/tx/57f267629b0445f5d9d5096dff676ebb03dbc440272fdf4a1ae3aaf91d648694)
- PASS LP posts 90% bid — tx `d858fc02190d458c8ad7bc84918150b04af72e82bca51b6807375e05d9438570` (https://stellar.expert/explorer/testnet/tx/d858fc02190d458c8ad7bc84918150b04af72e82bca51b6807375e05d9438570)
- PASS holder fills bid — tx `db3804612e69de60f20edb243c02563e466d9904e087ab5ab0ef924c781b9768` (https://stellar.expert/explorer/testnet/tx/db3804612e69de60f20edb243c02563e466d9904e087ab5ab0ef924c781b9768)
- PASS close epoch — tx `56dd659ae46cf4562c7871573ec0722830e7dd2296359c79de1a0373382c3b15` (https://stellar.expert/explorer/testnet/tx/56dd659ae46cf4562c7871573ec0722830e7dd2296359c79de1a0373382c3b15)
- PASS attest NAV 1.00 — tx `411ab892d3e376c6af472ed6660a73ffb8e0e7fc53f0b264d91a92da7607ccc8` (https://stellar.expert/explorer/testnet/tx/411ab892d3e376c6af472ed6660a73ffb8e0e7fc53f0b264d91a92da7607ccc8)
- PASS fund epoch with actual proceeds — tx `da752f1e9cd273dc0e588403bb5ab883c1acc69717e662df9c7fb3a62f135ea7` (https://stellar.expert/explorer/testnet/tx/da752f1e9cd273dc0e588403bb5ab883c1acc69717e662df9c7fb3a62f135ea7)
- PASS holder claims — tx `43e9ab6fe3bfb9795390ea4dcb20ec7fdae263293221f86f987d58fcbc778008` (https://stellar.expert/explorer/testnet/tx/43e9ab6fe3bfb9795390ea4dcb20ec7fdae263293221f86f987d58fcbc778008)
- PASS LP claims — tx `d2cbc3c84cfedfef819387f9025eb9f1b115ee5beb77389130a4e4a50b0ae762` (https://stellar.expert/explorer/testnet/tx/d2cbc3c84cfedfef819387f9025eb9f1b115ee5beb77389130a4e4a50b0ae762)

### Demo API 2026-12-16T06:14:04.655Z — cap
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `c1da823c2f55e83a55843883548b451d481d3d1319ae26e0176fef0d6dbf9bbb` (https://stellar.expert/explorer/testnet/tx/c1da823c2f55e83a55843883548b451d481d3d1319ae26e0176fef0d6dbf9bbb)
- PASS Request to cap — tx `2d0df37a71822d33b3c160875317db89ad559f3af4ddfa0f54db2ed42e94d797` (https://stellar.expert/explorer/testnet/tx/2d0df37a71822d33b3c160875317db89ad559f3af4ddfa0f54db2ed42e94d797)
- PASS Cap overflow rejected — expected CapExceeded (#11)
- PASS Close epoch — tx `28a60a8506ccf83be42ea83bd72a31e9bcf71b2b2b27dd38d3a15e1eb4fe757b` (https://stellar.expert/explorer/testnet/tx/28a60a8506ccf83be42ea83bd72a31e9bcf71b2b2b27dd38d3a15e1eb4fe757b)

### Demo API 2026-12-16T06:17:34.517Z — normal
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `bf8bc4067a72b60bf31c5098da271276b95caeefc59ea0f1a5e7eefc27f7374a` (https://stellar.expert/explorer/testnet/tx/bf8bc4067a72b60bf31c5098da271276b95caeefc59ea0f1a5e7eefc27f7374a)
- PASS Holder deposits RWA — tx `a3537053c10025d5ed1e32c94c3c485fdc8395de51e9cf2ce22f896c028e522f` (https://stellar.expert/explorer/testnet/tx/a3537053c10025d5ed1e32c94c3c485fdc8395de51e9cf2ce22f896c028e522f)
- PASS Register receipt — tx `1547d02796d0f094f6635f533d7bab19189e05529942d4e71ed0355c627106e8` (https://stellar.expert/explorer/testnet/tx/1547d02796d0f094f6635f533d7bab19189e05529942d4e71ed0355c627106e8)
- PASS LP posts 90% bid — tx `ee37f53469210456b52b39f1597697c73a09a682d564ed9a65c4c06faba632e5` (https://stellar.expert/explorer/testnet/tx/ee37f53469210456b52b39f1597697c73a09a682d564ed9a65c4c06faba632e5)
- PASS Holder fills bid — tx `59f1b9ecb636e08fb37f2f3ff0b5167806d23b941f1055b6e2f5ee5ed38d7120` (https://stellar.expert/explorer/testnet/tx/59f1b9ecb636e08fb37f2f3ff0b5167806d23b941f1055b6e2f5ee5ed38d7120)
- PASS Close epoch — tx `66da6ae651493ac5c260b10542afbbbbf2251f9a0d246e3e19f381687564ecb1` (https://stellar.expert/explorer/testnet/tx/66da6ae651493ac5c260b10542afbbbbf2251f9a0d246e3e19f381687564ecb1)
- PASS Attest NAV — tx `24d96da3deb91565154fe94a0c87191d930d3a10813cda1a41c9a3dae05738a7` (https://stellar.expert/explorer/testnet/tx/24d96da3deb91565154fe94a0c87191d930d3a10813cda1a41c9a3dae05738a7)
- PASS Fund epoch — tx `8247547472333ba59b8f3133d3229e05c26a08f891315bf0dbde36612b9fcf6b` (https://stellar.expert/explorer/testnet/tx/8247547472333ba59b8f3133d3229e05c26a08f891315bf0dbde36612b9fcf6b)
- PASS Holder claims — tx `fcad160c1779f1e3bd04a48ddcecef2e9092a86d2678b02f75d51a414e314a2e` (https://stellar.expert/explorer/testnet/tx/fcad160c1779f1e3bd04a48ddcecef2e9092a86d2678b02f75d51a414e314a2e)
- PASS LP claims — tx `2d65d1442bda138b20216acabe0520e27946552bd40b0932a49b650db8d3bd20` (https://stellar.expert/explorer/testnet/tx/2d65d1442bda138b20216acabe0520e27946552bd40b0932a49b650db8d3bd20)

### Demo API 2026-12-16T09:34:05.446Z — normal
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `54d8dace6199d8590924d9be597baa320d8cc2f35c34f36e351930507949bf8e` (https://stellar.expert/explorer/testnet/tx/54d8dace6199d8590924d9be597baa320d8cc2f35c34f36e351930507949bf8e)
- PASS Holder deposits RWA — tx `efbccf6d936674838e410d3ddae5b77c7e813d86fdbcffe394094c2c79b6e85f` (https://stellar.expert/explorer/testnet/tx/efbccf6d936674838e410d3ddae5b77c7e813d86fdbcffe394094c2c79b6e85f)
- PASS Register receipt — tx `02adab6352e3edd9546eb3e61065e316ec3abb027017ebdf2de7ae89c95d6ded` (https://stellar.expert/explorer/testnet/tx/02adab6352e3edd9546eb3e61065e316ec3abb027017ebdf2de7ae89c95d6ded)
- PASS LP posts 90% bid — tx `b052a3ed92f54944844a277f65d91e5c037554ecf2e3257e5a432b6f5a18846e` (https://stellar.expert/explorer/testnet/tx/b052a3ed92f54944844a277f65d91e5c037554ecf2e3257e5a432b6f5a18846e)
- PASS Holder fills bid — tx `7775f985a72252b91715999d419cc3fb07b4ebdac89f37f03c9b61654257c604` (https://stellar.expert/explorer/testnet/tx/7775f985a72252b91715999d419cc3fb07b4ebdac89f37f03c9b61654257c604)
- PASS Close epoch — tx `d57a0fe0958623fc5cc133d8f2664c5d88377cb81cf7d1301d86084a8288f3e5` (https://stellar.expert/explorer/testnet/tx/d57a0fe0958623fc5cc133d8f2664c5d88377cb81cf7d1301d86084a8288f3e5)
- PASS Attest NAV — tx `e385d2b25ae0ef7295cee517eb67bd5efdcb31a15ec3225c27c08ba59017523e` (https://stellar.expert/explorer/testnet/tx/e385d2b25ae0ef7295cee517eb67bd5efdcb31a15ec3225c27c08ba59017523e)
- PASS Fund epoch — tx `636ba9d933e1b1189ab85c28cccf9396bfacb1b433515c18d94e21689c050a2f` (https://stellar.expert/explorer/testnet/tx/636ba9d933e1b1189ab85c28cccf9396bfacb1b433515c18d94e21689c050a2f)
- PASS Holder claims — tx `c150e69f571cf2c8f2af4ef21bcd9b6378ee3b1cc991147e7698394bb2b54801` (https://stellar.expert/explorer/testnet/tx/c150e69f571cf2c8f2af4ef21bcd9b6378ee3b1cc991147e7698394bb2b54801)
- PASS LP claims — tx `de104617d1469f299f12ba7fdddfbe5021269b59d0ffe67bc1a9d1b394853db3` (https://stellar.expert/explorer/testnet/tx/de104617d1469f299f12ba7fdddfbe5021269b59d0ffe67bc1a9d1b394853db3)

### Demo API 2026-12-16T09:37:00.636Z — clawback
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `c0658ae08559a6477c48ec069c6dd350087492132e36048fc51ae292bde70e2d` (https://stellar.expert/explorer/testnet/tx/c0658ae08559a6477c48ec069c6dd350087492132e36048fc51ae292bde70e2d)
- PASS Holder deposits before clawback — tx `0b1ac739d2b423b3871f7b7ab25184b4c7e69261b03fca32bbaf0ce7416ddd4d` (https://stellar.expert/explorer/testnet/tx/0b1ac739d2b423b3871f7b7ab25184b4c7e69261b03fca32bbaf0ce7416ddd4d)
- PASS Issuer claws back vault RWA — tx `39e60bb08f808eb49515854790a33bc826183a035ca7c34e7af3b050a3eb2ebe` (https://stellar.expert/explorer/testnet/tx/39e60bb08f808eb49515854790a33bc826183a035ca7c34e7af3b050a3eb2ebe)
- PASS Shortfall request rejected — expected RwaShortfall (#13)
- PASS Issuer restores clawed-back RWA — tx `ca5f27bcd48a88993ce753239db1870b63674f47ab8530270838d06030c3274e` (https://stellar.expert/explorer/testnet/tx/ca5f27bcd48a88993ce753239db1870b63674f47ab8530270838d06030c3274e)
- PASS Holder restores vault balance — tx `6ae15e605c4767f3b0f53090f960efeee4c059ec35ffad9a2175217575a994f6` (https://stellar.expert/explorer/testnet/tx/6ae15e605c4767f3b0f53090f960efeee4c059ec35ffad9a2175217575a994f6)
- PASS Close epoch — tx `35cf2d9d48bef9c35fd55fc6303a60acd0dbccb1c3cb9e3dd64d14fa712734f3` (https://stellar.expert/explorer/testnet/tx/35cf2d9d48bef9c35fd55fc6303a60acd0dbccb1c3cb9e3dd64d14fa712734f3)

### Demo API 2026-12-16T09:38:00.767Z — cap
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `7867321ad69c98df5cc38a09b60f4493da2520a536f486b77f55318c600ee928` (https://stellar.expert/explorer/testnet/tx/7867321ad69c98df5cc38a09b60f4493da2520a536f486b77f55318c600ee928)
- PASS Request to cap — tx `0cf12ba485c5a7de3fbee653d1fb479d845419e95e01946bd10a702248ad54cb` (https://stellar.expert/explorer/testnet/tx/0cf12ba485c5a7de3fbee653d1fb479d845419e95e01946bd10a702248ad54cb)
- PASS Cap overflow rejected — expected CapExceeded (#11)
- PASS Close epoch — tx `9d71c67c22bcd0381f318319c20f57a665b6c6204d6572a4b88fe5af9a3aa3f0` (https://stellar.expert/explorer/testnet/tx/9d71c67c22bcd0381f318319c20f57a665b6c6204d6572a4b88fe5af9a3aa3f0)

### Demo API 2026-12-16T09:39:00.312Z — book
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `4ce37c289da9894398db288e25225ca757870d0e01fb896ad838aae894f8d504` (https://stellar.expert/explorer/testnet/tx/4ce37c289da9894398db288e25225ca757870d0e01fb896ad838aae894f8d504)
- PASS Holder deposits book inventory — tx `b0aa28e72066540498e759e427ee88b5661a8939120dfc5b00ba8764375c2eec` (https://stellar.expert/explorer/testnet/tx/b0aa28e72066540498e759e427ee88b5661a8939120dfc5b00ba8764375c2eec)
- PASS Register book receipt — tx `745fb78256004e84adfa2d19a66ea84ebc8799e20453ceeb78d36a2c89263cab` (https://stellar.expert/explorer/testnet/tx/745fb78256004e84adfa2d19a66ea84ebc8799e20453ceeb78d36a2c89263cab)
- PASS LP escrows book bid — tx `cc47363c2f57b52016a42e0f4dc6f08c2059cafb2664da6c12e4eccac8c253a3` (https://stellar.expert/explorer/testnet/tx/cc47363c2f57b52016a42e0f4dc6f08c2059cafb2664da6c12e4eccac8c253a3)
- PASS Read bid book
- PASS Close epoch — tx `205c8c847e5c3fc65178d6a33cd8051a827f9cfc3312547821b0e8e0720605e0` (https://stellar.expert/explorer/testnet/tx/205c8c847e5c3fc65178d6a33cd8051a827f9cfc3312547821b0e8e0720605e0)

### Demo API 2026-12-16T09:42:01.759Z — freeze
- Vault: `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX`; book: `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M`
- PASS Open epoch — tx `d83fa766d8a7b1aa53776bf7a89d2ec028001c8072867102baf4be48d60fb46a` (https://stellar.expert/explorer/testnet/tx/d83fa766d8a7b1aa53776bf7a89d2ec028001c8072867102baf4be48d60fb46a)
- PASS Freeze vault authorization — tx `24b68ff8e03ce73103cc605aeffe61d25c306a02a04babf6db302bcbd918d5eb` (https://stellar.expert/explorer/testnet/tx/24b68ff8e03ce73103cc605aeffe61d25c306a02a04babf6db302bcbd918d5eb)
- PASS Frozen request rejected — expected RwaNotAuthorized (#14)
- PASS Restore vault authorization — tx `b89cdac4ac76fd894210ca36fde839d232b49a555233ad4a04b0228d1267c7d3` (https://stellar.expert/explorer/testnet/tx/b89cdac4ac76fd894210ca36fde839d232b49a555233ad4a04b0228d1267c7d3)
- PASS Request after re-authorization — tx `624c5a80a8793e70185947d90fecdeeeb18ae9e266e06d5e66b3423f6b258fd4` (https://stellar.expert/explorer/testnet/tx/624c5a80a8793e70185947d90fecdeeeb18ae9e266e06d5e66b3423f6b258fd4)
- PASS Close epoch — tx `6221709a96e217f8f4b0acc7b47e5b77cb27d245161fce08b41e298eb2a29c70` (https://stellar.expert/explorer/testnet/tx/6221709a96e217f8f4b0acc7b47e5b77cb27d245161fce08b41e298eb2a29c70)

### Guided sandbox 2026-12-16T21:23:42.000Z

A fresh per-visitor vault and discount book, provisioned from the committed Wasm
hashes, then driven through the ten-step UI. Holder and LP keys were generated in
the browser and are not recorded here.

- Vault: `CCKHWJWLX6UQTIR55FZO7XQJ2HGVZ3F5NDT45GSMZXWK7AQJKAMO7O4G`; book: `CCKXNRPGWQT6GG3YLKPDGGZRBFYDSWYSHMQF7QZL7AG3HJPKMG4SSTXM`
- Holder: `GDITUYRUA7RR2SL3DOVYPZZYPBQYXP4AXDWZUGTEDEK3NMU6LMROEMUE`; LP: `GBLTDRBRGE4FO742XVSTNPHF3AGL2HRLPRNPRIKXXG65TA5ESFDVRDNG`
- Setup (14 transactions):
  - Fund holder XLM — tx `cea3ed95df222d2e393a7f4bac65621e36dfc275f68eba45949d3326887ee52c`
  - Fund LP XLM — tx `b2299cf9f58e871f1b378b7ad7f5a66ba3eab9c045f1a7b0706041339e6834d3`
  - Holder trustlines UNQRWA + UNQUSD — tx `cf1d412a41c562804bc3e868a6e0081f780c41969a35871de720bf5a91ca48f0`
  - LP trustline UNQUSD — tx `622047cb568684d432e3bcbef2bf8741d7d305ce22b1e94ef2e3a378fa48ee66`
  - Authorize holder UNQRWA trustline — tx `32f3f06bbf53f10a1fe9b1dd8791e06767d9877a286fecc50ad292ea8fb0b631`
  - Authorize holder + LP UNQUSD trustlines — tx `3cc7642f597324e40a9de365b8c552036bd69d4945e3d34e8a59fd281004b5d6`
  - Deploy session vault — tx `4600cd2327464366899e9a6c208d3a992d801e3b578cb1a5fddbe73a5611e4ff`
  - Deploy session book — tx `e990c81ae322c30994e61d070cbf2f17fd6bc12a1c8f50acb783e784663f6632`
  - Authorize vault in UNQRWA SAC — tx `93c80590578abc35e7fdfe5031f8474fe8879e9ee6c990a3c983d06ac78d0eda`
  - Authorize vault in UNQUSD SAC — tx `d913b03969bcaa26051f27a0bc5faa0986ebaeb749c29917683febac7f0ac12c`
  - Authorize book in UNQUSD SAC — tx `f0b3c64be9be9fc21c1ff90404c384946d55a4bf3468499bdfe6ed84c1d2977e`
  - Mint 10 mock UNQRWA to holder — tx `88eab2d1ee4bea780d69e313121c495e641cfc078b53918c84bee664332a5e47`
  - Mint 10 mock UNQUSD to LP — tx `5bcdf53f1566f260c0e6b274246f5c633c036877f5340ef973b42e5b4e5452ff`
  - Mint 10 mock UNQUSD to agent — tx `843641f08591be29d739c019807104d4cd3ef2f035557cc7d8c4623129296497`
- PASS Open epoch — tx `5b66a14d5a50a679be8215ee83951f9b5059242b574b5e3bffcd72331b209b25` (https://stellar.expert/explorer/testnet/tx/5b66a14d5a50a679be8215ee83951f9b5059242b574b5e3bffcd72331b209b25)
- PASS Deposit 10 UNQRWA — tx `10ff8f075bcc0bdec95e805fa990bfb59c2d9a4162eea97f36b9b811c5d25da1` (https://stellar.expert/explorer/testnet/tx/10ff8f075bcc0bdec95e805fa990bfb59c2d9a4162eea97f36b9b811c5d25da1)
- PASS Register receipt market — tx `4ba57ed43b74c4dfe942058fcd7cd3c4e53feba635df55ed0c1c783aef69274f` (https://stellar.expert/explorer/testnet/tx/4ba57ed43b74c4dfe942058fcd7cd3c4e53feba635df55ed0c1c783aef69274f)
- PASS Post 90% bid — tx `926cd3b98dd86b97c474c1c8948189a705a0ecef2c4caca15a042265b547c28a` (https://stellar.expert/explorer/testnet/tx/926cd3b98dd86b97c474c1c8948189a705a0ecef2c4caca15a042265b547c28a)
- PASS Fill 1 receipt — tx `fcc096489b1080479873a527ab3ae810f853cbd778bf91d74bd94cba457e4378` (https://stellar.expert/explorer/testnet/tx/fcc096489b1080479873a527ab3ae810f853cbd778bf91d74bd94cba457e4378)
- PASS Close epoch — tx `2998dcbfbfeb021e83a07bba64c63f2a18c7bc58044dbda79c8b429d8d09352b` (https://stellar.expert/explorer/testnet/tx/2998dcbfbfeb021e83a07bba64c63f2a18c7bc58044dbda79c8b429d8d09352b)
- PASS Attest NAV 1.00 — tx `593d4bd9cc775ecffd84303b5e9359aacc2d448d6cef6fb56950d07c46d9262d` (https://stellar.expert/explorer/testnet/tx/593d4bd9cc775ecffd84303b5e9359aacc2d448d6cef6fb56950d07c46d9262d)
- PASS Fund epoch with 10 UNQUSD — tx `728f12b8b5258fb35430dc01de8192dea0e7ef6f599725835a0534b632ffd640` (https://stellar.expert/explorer/testnet/tx/728f12b8b5258fb35430dc01de8192dea0e7ef6f599725835a0534b632ffd640)
- PASS Holder claims 9 receipts — tx `c6a33934fb5794c5176f02a31c440f5c1539b024e74a76e95c6f01a3598a5321` (https://stellar.expert/explorer/testnet/tx/c6a33934fb5794c5176f02a31c440f5c1539b024e74a76e95c6f01a3598a5321)
- PASS LP claims 1 receipt — tx `630e1f73df359e51f68d364d0a2f2f0d688847b0bfb2b284b4b6496bc7a9b1c4` (https://stellar.expert/explorer/testnet/tx/630e1f73df359e51f68d364d0a2f2f0d688847b0bfb2b284b4b6496bc7a9b1c4)
- Final: holder UNQRWA `0`, UNQUSD `99000000`, receipts `0`; LP UNQUSD `101000000`, receipts `0`; vault UNQRWA `0`, UNQUSD `0`; book `0`; epoch `Settled`.

### Hosted guided sandbox 2026-12-17T09:44:08.000Z

Full ten-step session through the hosted Vercel function at
<https://unqueue-one.vercel.app/>. Holder and LP keys were throwaway keys generated
for the run; no secret is recorded here.

- Vault: `CDIHPTGOGVEVGDZWUMPCHSUTRK7H5O7ONL2DKY75C6I6SX6SLIFUS7SQ`; book: `CAOR6YTMIFMNTLTOPLW33P2M7LFTUULB7J23OBNZ73VU6K7WHPC7WAGQ`
- Holder: `GAH7C6R6XZYT5L43IPAXWJPM6Y2HWSCSKC4JM4AV4HC5M3SFUQLCDNQZ`; LP: `GCLHPN2KCGEK4L2QSSFXVZHWNGIZOXUT7MQHS3RJSKF7IS2IW44W6ZNO`
- PASS Open epoch — tx `669134ccc0ea88f24126f2343b4a59c493d9e82bfa3beb62c019810e8e240e48` (https://stellar.expert/explorer/testnet/tx/669134ccc0ea88f24126f2343b4a59c493d9e82bfa3beb62c019810e8e240e48)
- PASS Deposit 10 UNQRWA — tx `4188700394ea325563c9b94c04e53d9af74db1afc27e8163d1328711155d22d0` (https://stellar.expert/explorer/testnet/tx/4188700394ea325563c9b94c04e53d9af74db1afc27e8163d1328711155d22d0)
- PASS Register receipt market — tx `006c9368692c50823ff6485a4f10796921f2b585c7562863652211f57936a592` (https://stellar.expert/explorer/testnet/tx/006c9368692c50823ff6485a4f10796921f2b585c7562863652211f57936a592)
- PASS Post 90% bid — tx `5505ad8eb686ec0cb34d2c21190a7d4014239ca0c69757343ba5f11df047ba32` (https://stellar.expert/explorer/testnet/tx/5505ad8eb686ec0cb34d2c21190a7d4014239ca0c69757343ba5f11df047ba32)
- PASS Fill 1 receipt — tx `366f37cd8884520ae85a91c2e6a3e376a3975415a220f7e0d58744dec24664fe` (https://stellar.expert/explorer/testnet/tx/366f37cd8884520ae85a91c2e6a3e376a3975415a220f7e0d58744dec24664fe)
- PASS Close epoch (409 waiting, 22 s retry-after) — tx `3c901f38bcd94f8d6cc08f1fc86509f7c618477cd388bd0556b1e624120cdeb0` (https://stellar.expert/explorer/testnet/tx/3c901f38bcd94f8d6cc08f1fc86509f7c618477cd388bd0556b1e624120cdeb0)
- PASS Attest NAV 1.00 — tx `acc513b8a841dd3af2cfb5a8d8b07b6b924009905155dc0f81c4d73c4e3d6b20` (https://stellar.expert/explorer/testnet/tx/acc513b8a841dd3af2cfb5a8d8b07b6b924009905155dc0f81c4d73c4e3d6b20)
- PASS Fund epoch with 10 UNQUSD — tx `a47ec5ddb1f4f0cd993588a7314f16cc41586b2c620d293637eb1b3b11f2fde7` (https://stellar.expert/explorer/testnet/tx/a47ec5ddb1f4f0cd993588a7314f16cc41586b2c620d293637eb1b3b11f2fde7)
- PASS Holder claims 9 receipts — tx `2a89006f59c048ab0b2f04b5d4de6c6e2a8f60fb96a13f0bc18a21e5c15acdc5` (https://stellar.expert/explorer/testnet/tx/2a89006f59c048ab0b2f04b5d4de6c6e2a8f60fb96a13f0bc18a21e5c15acdc5)
- PASS LP claims 1 receipt — tx `016b698556f119708ea515b2581978693511754e869833ad681eb246a0deb084` (https://stellar.expert/explorer/testnet/tx/016b698556f119708ea515b2581978693511754e869833ad681eb246a0deb084)
- Final: holder UNQRWA `0`, UNQUSD `99000000`, receipts `0`; LP UNQUSD `101000000`, receipts `0`; vault UNQRWA `0`, UNQUSD `0`; book `0`; epoch `Settled`; hosted meta `ready:true` with all four sandbox roles `valid`.
