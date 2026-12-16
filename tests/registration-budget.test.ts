import { BroadcastTxError, SigningStargateClient, TimeoutError } from '@cosmjs/stargate';
import { RegistrationController } from '../src/controllers/registration.controller';
import { MemolessService } from '../src/services/memoless.service';
import { RegistrationService } from '../src/services/registration.service';
import { TransactionService } from '../src/services/transaction.service';
import { RegistrationBudget, RegistrationBudgetError } from '../src/utils/registration-budget';

const HOUR = 60 * 60 * 1000;

describe('RegistrationBudget', () => {
  let now = 1_000_000_000_000;
  beforeEach(() => jest.spyOn(Date, 'now').mockImplementation(() => now));
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.REGISTRATION_LIMIT_PER_HOUR;
  });

  it('limits a rolling hour, and frees up as it passes', () => {
    const budget = new RegistrationBudget(2, 0);
    budget.consume();
    now += HOUR / 2;
    budget.consume();
    expect(() => budget.consume()).toThrow('2 per hour');
    now += HOUR / 2;
    budget.consume();
    expect(() => budget.consume()).toThrow(RegistrationBudgetError);
  });

  it('limits a rolling day', () => {
    const budget = new RegistrationBudget(2, 3);
    for (let i = 0; i < 3; i++) {
      budget.consume();
      now += HOUR;
    }
    expect(() => budget.consume()).toThrow('3 per day');
    now += 21 * HOUR;
    budget.consume();
  });

  it('gives back exactly the registration that cost nothing', () => {
    const budget = new RegistrationBudget(2, 0);
    const release = budget.consume();
    budget.consume();
    release();
    release();
    budget.consume();
    expect(() => budget.consume()).toThrow('2 per hour');
  });

  it('keeps half of the limit for our own callers', () => {
    const budget = new RegistrationBudget(4, 0);
    budget.consume(true);
    budget.consume(true);
    expect(() => budget.consume(true)).toThrow('2 per hour');
    budget.consume();
    budget.consume();
    expect(() => budget.consume()).toThrow('4 per hour');
  });

  it('0 means no limit, and a typo is refused', () => {
    const budget = new RegistrationBudget(0, 0);
    for (let i = 0; i < 2000; i++) budget.consume();
    process.env.REGISTRATION_LIMIT_PER_HOUR = '6o';
    expect(() => new RegistrationBudget()).toThrow('REGISTRATION_LIMIT_PER_HOUR');
  });
});

describe('/register against the limit', () => {
  const OWN = '127.0.0.1';
  const PUBLIC = '203.0.113.7';
  let signAndBroadcast: jest.Mock;
  let connect: jest.SpyInstance;

  beforeEach(() => {
    signAndBroadcast = jest.fn().mockResolvedValue({ code: 0, transactionHash: 'HASH', events: [] });
    connect = jest.spyOn(SigningStargateClient, 'connectWithSigner').mockResolvedValue({ signAndBroadcast } as any);
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.RATE_LIMIT_EXEMPT_IPS;
  });

  // The real services down to the cosmjs client, which is the only part faked. Nothing is sent.
  const start = (perHour: string, exemptIps?: string) => {
    process.env.REGISTRATION_LIMIT_PER_HOUR = perHour;
    if (exemptIps) process.env.RATE_LIMIT_EXEMPT_IPS = exemptIps;
    else delete process.env.RATE_LIMIT_EXEMPT_IPS;
    const config = { network: 'mainnet', rpcUrl: 'http://127.0.0.1:1', apiUrl: 'http://127.0.0.1:1' } as any;
    const wallet = {
      getBalance: async () => '40',
      getAddress: () => 'thor1x',
      createCosmJSWallet: async () => ({ getAccounts: async () => [{ address: 'thor1x' }] })
    } as any;
    const node = {
      getMemoReference: async () => ({ asset: 'BTC.BTC', memo: 'm', reference: '31080', height: '1', registration_hash: 'HASH', registered_by: 'thor1x' })
    } as any;
    const memoless = new MemolessService(node, new TransactionService(wallet, config), wallet, config);
    jest.spyOn(memoless, 'getValidAssetsForRegistration').mockResolvedValue([{ asset: 'BTC.BTC', decimals: 8, status: 'Available' }] as any);
    const service = new RegistrationService(
      memoless,
      wallet,
      { createRegistration: async () => 'id' } as any,
      { isAnyNotificationEnabled: () => false } as any,
      config
    );
    delete process.env.REGISTRATION_LIMIT_PER_HOUR;
    const controller = new RegistrationController(service);
    return async (ip = OWN) => {
      const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      await controller.registerMemo({ ip, body: { asset: 'BTC.BTC', memo: '=:e:0xabc' } } as any, res);
      return { status: res.status.mock.calls[0][0], code: res.json.mock.calls[0][0].error?.code };
    };
  };

  it('past it answers 429 and broadcasts nothing', async () => {
    const register = start('1');
    expect((await register()).status).toBe(201);
    expect(await register()).toEqual({ status: 429, code: 'REGISTRATION_LIMIT' });
    expect(signAndBroadcast).toHaveBeenCalledTimes(1);
  });

  it('an RPC that cannot be reached, or a refusal by the node, does not use it up', async () => {
    const register = start('1');
    connect.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    expect((await register()).status).toBe(500);
    signAndBroadcast.mockRejectedValueOnce(new BroadcastTxError(5, 'sdk', 'insufficient funds'));
    expect((await register()).status).toBe(500);
    expect((await register()).status).toBe(201);
    expect((await register()).status).toBe(429);
  });

  it.each([
    ['a timeout waiting for the block', () => signAndBroadcast.mockRejectedValueOnce(new TimeoutError('not yet found', 'HASH'))],
    ['a dropped connection while sending', () => signAndBroadcast.mockRejectedValueOnce(new Error('socket hang up'))],
    ['a transaction that failed in its block', () => signAndBroadcast.mockResolvedValueOnce({ code: 5, rawLog: 'failed', transactionHash: 'HASH' })]
  ])('%s still counts: it may have been paid for', async (_name, fail) => {
    const register = start('1');
    fail();
    expect((await register()).status).toBe(500);
    expect((await register()).status).toBe(429);
  });

  it('public callers cannot lock out our own', async () => {
    const register = start('2', OWN);
    expect((await register(PUBLIC)).status).toBe(201);
    expect((await register(PUBLIC)).status).toBe(429);
    expect((await register(`::ffff:${OWN}`)).status).toBe(201);
  });

  it('with no caller of our own configured, everyone has the whole limit', async () => {
    const register = start('2');
    expect((await register(PUBLIC)).status).toBe(201);
    expect((await register(PUBLIC)).status).toBe(201);
    expect((await register(PUBLIC)).status).toBe(429);
  });
});
