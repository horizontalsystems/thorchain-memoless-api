import http from 'http';
import { AddressInfo } from 'net';
import { MemolessService } from '../src/services/memoless.service';
import { RegistrationService } from '../src/services/registration.service';
import { ThorchainApiService } from '../src/services/thorchain-api.service';
import { NetworkConfig } from '../src/types';
import { pollUntil } from '../src/utils/poll';

// A local THORNode whose API answers the first `lag` memo reads from the block before the
// registration, with the two answers a real one gives. Nothing is broadcast.
const TX = 'ABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABAB';
const MEMO = '=:e:0x000000000000000000000000000000000000dEaD:100000000/0/15';
const VAULT = 'bc1qvault';

describe('reads right after a registration, on a lagging node', () => {
  let node: http.Server;
  let lag = 0;
  let used = '0';
  let memoReads = 0;
  let checkReads = 0;
  let config: NetworkConfig;

  beforeAll(async () => {
    node = http.createServer((req, res) => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const url = req.url!;
      if (url.startsWith('/thorchain/memo/check/')) {
        return ++checkReads <= lag
          ? send(200, { reference: '31080', available: true, expires_at: '0', usage_count: '0', max_use: '1', can_register: true, memo: '' })
          : send(200, { reference: '31080', available: false, expires_at: '29122142', usage_count: used, max_use: '1', can_register: false, memo: MEMO });
      }
      if (url.startsWith('/thorchain/memo/')) {
        return ++memoReads <= lag
          ? send(400, { code: 3, message: `reference memo not found for hash: ${TX}: invalid request`, details: [] })
          : send(200, { asset: 'BTC.BTC', memo: MEMO, reference: '31080', height: '29118542', registration_hash: TX, registered_by: 'thor1x', used_by_txs: [] });
      }
      if (url === '/thorchain/pools') return send(200, [{ asset: 'BTC.BTC', status: 'Available', balance_asset: '1', balance_rune: '1', asset_tor_price: '1' }]);
      if (url === '/thorchain/network') return send(200, { rune_price_in_tor: '42730000', native_tx_fee_rune: '2000000' });
      if (url === '/thorchain/lastblock/THORCHAIN') return send(200, [{ chain: 'THORCHAIN', thorchain: 29118542 }]);
      if (url === '/thorchain/inbound_addresses') return send(200, [{ chain: 'BTC', address: VAULT, halted: false, dust_threshold: '1000' }]);
      return send(404, {});
    });
    await new Promise<void>(resolve => node.listen(0, '127.0.0.1', resolve));
    config = {
      network: 'mainnet',
      apiUrl: `http://127.0.0.1:${(node.address() as AddressInfo).port}`,
      rpcUrl: 'http://127.0.0.1:1'
    } as NetworkConfig;
  });

  afterAll(() => new Promise<void>(resolve => node.close(() => resolve())));

  beforeEach(() => {
    lag = 0;
    used = '0';
    memoReads = 0;
    checkReads = 0;
  });

  const memoless = () => new MemolessService(new ThorchainApiService(config), {} as any, {} as any, config);
  const registration = () => new RegistrationService(memoless(), {} as any, {} as any, {} as any, config);
  const preflight = () => registration().preflightCheck({ asset: 'BTC.BTC', reference: '31080', amount: '0.99931080', inputType: 'asset' });

  it('register waits for the memo reference', async () => {
    lag = 2;
    expect((await memoless().getMemoReference(TX)).reference).toBe('31080');
    expect(memoReads).toBe(3);
  });

  it('preflight waits for the registration', async () => {
    lag = 2;
    const result = await preflight();
    expect(result.isValid).toBe(true);
    expect(result.deposit?.inbound_address).toBe(VAULT);
    expect(result.validationDetails.blocksRemaining).toBe(3600);
    expect(checkReads).toBe(3);
  });

  it('reads once when the node is up to date', async () => {
    await memoless().getMemoReference(TX);
    expect((await preflight()).isValid).toBe(true);
    expect([memoReads, checkReads]).toEqual([1, 1]);
  });

  it('does not wait on a reference that is used up', async () => {
    used = '1';
    expect((await preflight()).isValid).toBe(false);
    expect(checkReads).toBe(1);
  });

  it('gives up within the time limit, with the error it gave before', async () => {
    lag = Infinity;
    const startedAt = Date.now();
    const [reference, check] = await Promise.allSettled([memoless().getMemoReference(TX), preflight()]);
    expect(Date.now() - startedAt).toBeLessThan(13000);
    expect(reference.status).toBe('rejected');
    expect((check as PromiseFulfilledResult<any>).value.errors[0]).toBe('Reference ID is not registered yet - available for registration');
  });
});

describe('pollUntil', () => {
  const limits = { intervalMs: 50, timeoutMs: 400 };
  const after = <T>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), ms));
  const elapsed = async (run: () => Promise<unknown>) => {
    const startedAt = Date.now();
    await run();
    return Date.now() - startedAt;
  };

  it('does not outlast the limit when a read hangs', async () => {
    const ms = await elapsed(() =>
      expect(pollUntil('x', () => after(650, 'late'), () => true, limits)).rejects.toThrow('no answer within 400ms')
    );
    expect(ms).toBeLessThan(600);
  });

  it('returns the last answer when a later read hangs', async () => {
    let reads = 0;
    const ms = await elapsed(async () =>
      expect(await pollUntil('x', () => after(++reads === 1 ? 1 : 650, 'not yet'), () => false, limits)).toBe('not yet')
    );
    expect(ms).toBeLessThan(600);
    expect(reads).toBe(2);
  });

  it('a read that fails after the limit is not an unhandled rejection', async () => {
    const fail = () => after(450, null).then(() => { throw new Error('late'); });
    await expect(pollUntil('x', fail, () => true, limits)).rejects.toThrow('no answer');
    await after(150, null);
  });
});
