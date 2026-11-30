import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockVerifyIdToken,
  mockUserFindOne,
  mockUserFindOneAndUpdate,
  mockDocumentCreate,
  mockWorkspaceFindOne,
  mockDocumentUpdateMany,
  mockSendMail,
  mockCreateTransport,
} = vi.hoisted(() => {
  const sendMail = vi.fn();
  return {
    mockVerifyIdToken: vi.fn(),
    mockUserFindOne: vi.fn(),
    mockUserFindOneAndUpdate: vi.fn(),
    mockDocumentCreate: vi.fn(),
    mockWorkspaceFindOne: vi.fn(),
    mockDocumentUpdateMany: vi.fn(),
    mockSendMail: sendMail,
    mockCreateTransport: vi.fn(() => ({ sendMail })),
  };
});

vi.mock('../config/firebaseAdmin.js', () => ({
  firebaseAuth: {
    verifyIdToken: mockVerifyIdToken,
  },
}));

vi.mock('../models/User.js', () => ({
  UserModel: {
    findOne: mockUserFindOne,
    findOneAndUpdate: mockUserFindOneAndUpdate,
  },
}));

vi.mock('../models/Document.js', () => ({
  DocumentModel: {
    find: vi.fn(),
    findById: vi.fn(),
    create: mockDocumentCreate,
    countDocuments: vi.fn(),
    updateMany: mockDocumentUpdateMany,
  },
}));

vi.mock('../models/Workspace.js', () => ({
  WorkspaceModel: {
    find: vi.fn(),
    findOne: mockWorkspaceFindOne,
    create: vi.fn(),
  },
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: mockCreateTransport,
  },
}));

import { createApp } from '../app.js';
import { consumeSearchQuota } from '../middleware/searchEntitlement.js';
import { generateCitation } from '../services/citationGeneration.js';
import { sanitizeHtmlFragment } from '../services/htmlSanitizer.js';

describe('sanitizeHtmlFragment', () => {
  it('strips dangerous tags, event handlers, and scriptable URIs while keeping formatting', () => {
    const dirty =
      '<p style="color: #111" onclick="alert(1)">Hello <strong>world</strong></p>' +
      '<script>steal()</script><iframe src="https://evil.test"></iframe>' +
      '<a href="javascript:alert(1)">bad</a><img src="x" onerror="alert(2)" />';

    const clean = sanitizeHtmlFragment(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<p style="color: #111">Hello <strong>world</strong></p>');
  });
});

describe('generateCitation', () => {
  it('escapes HTML in source metadata and builds clean bibliography entries', () => {
    const response = generateCitation(
      [
        {
          id: '1',
          provider: 'crossref',
          title: 'Testing <script>alert(1)</script> citations',
          authors: [{ family: 'Smith', given: 'Jane' }],
          year: 2024,
          containerTitle: 'Journal & Review',
          doi: '10.1000/xyz',
        },
      ],
      'harvard-ctr',
      'All years',
    );

    expect(response.sourceCount).toBe(1);
    expect(response.bibliographyString).not.toContain('<script>');
    expect(response.bibliographyString).toContain('&lt;script&gt;');
    expect(response.bibliographyString).toContain('Smith, J. (2024)');
  });
});

describe('consumeSearchQuota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resets searchCount to 1 atomically when a new month starts instead of incrementing old count', async () => {
    mockUserFindOne.mockResolvedValue({
      firebaseUid: 'uid-1',
      subscriptionTier: 'free',
      searchCount: 9,
      searchCountResetAt: new Date('2026-10-01T00:00:00.000Z'),
    });
    mockUserFindOneAndUpdate.mockResolvedValueOnce({
      firebaseUid: 'uid-1',
      subscriptionTier: 'free',
      searchCount: 1,
    });

    const decision = await consumeSearchQuota(
      { uid: 'uid-1', email: 'student@example.edu' },
      new Date('2026-11-15T12:00:00.000Z'),
    );

    expect(decision).toEqual({ allowed: true });
    expect(mockUserFindOneAndUpdate).toHaveBeenCalledTimes(1);
    const [, updatePayload] = mockUserFindOneAndUpdate.mock.calls[0];
    expect(updatePayload).toEqual({
      $set: {
        searchCount: 1,
        searchCountResetAt: new Date(2026, 10, 1),
      },
    });
  });

  it('denies searches once the monthly free limit is reached', async () => {
    mockUserFindOne
      .mockResolvedValueOnce({
        firebaseUid: 'uid-2',
        subscriptionTier: 'free',
        searchCount: 10,
        searchCountResetAt: new Date(2026, 10, 1),
      })
      .mockResolvedValueOnce({
        firebaseUid: 'uid-2',
        subscriptionTier: 'free',
        searchCount: 10,
        searchCountResetAt: new Date(2026, 10, 1),
      });
    mockUserFindOneAndUpdate.mockResolvedValue(null);

    const decision = await consumeSearchQuota(
      { uid: 'uid-2', email: 'student@example.edu' },
      new Date(2026, 10, 15),
    );

    expect(decision).toEqual({ allowed: false, used: 10, limit: 10 });
  });
});

describe('HTTP routes (Paystack, Contact, Documents, Workspaces, Security Headers)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;

  beforeAll(async () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_secret_123';
    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_USER = 'mailer@example.com';
    process.env.SMTP_PASS = 'secret';
    process.env.CONTACT_TO_EMAIL = 'support@example.com';
    process.env.CONTACT_FROM_EMAIL = 'mailer@example.com';

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sets helmet security headers on responses', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('verifies Paystack webhook signature over raw JSON body and updates user tier', async () => {
    const payload = JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'ref_123',
        customer: { customer_code: 'CUS_abc' },
        plan: { plan_code: 'PLN_xyz' },
        metadata: { firebaseUid: 'uid-pay-1', tier: 'premium' },
      },
    });

    const invalidRes = await fetch(`${baseUrl}/api/webhooks/paystack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': 'wrong-signature',
      },
      body: payload,
    });
    expect(invalidRes.status).toBe(401);

    mockUserFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });
    mockUserFindOneAndUpdate.mockResolvedValue({});

    const validSig = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!)
      .update(Buffer.from(payload))
      .digest('hex');

    const validRes = await fetch(`${baseUrl}/api/webhooks/paystack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': validSig,
      },
      body: payload,
    });

    expect(validRes.status).toBe(200);
    expect(mockUserFindOneAndUpdate).toHaveBeenCalledWith(
      { firebaseUid: 'uid-pay-1' },
      expect.objectContaining({
        $set: expect.objectContaining({
          subscriptionTier: 'premium',
          subscriptionStatus: 'active',
        }),
      }),
      { upsert: true },
    );
  });

  it('parses JSON body on Paystack checkout route and validates tier', async () => {
    mockVerifyIdToken.mockResolvedValue({
      uid: 'uid-checkout',
      email: 'student@example.edu',
      name: 'Student',
    });
    mockUserFindOneAndUpdate.mockResolvedValue({});

    const badRes = await fetch(`${baseUrl}/api/webhooks/paystack/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
      body: JSON.stringify({ tier: 'enterprise' }),
    });

    expect(badRes.status).toBe(400);
  });

  it('sanitizes HTML when creating documents and rejects invalid document IDs cleanly', async () => {
    mockVerifyIdToken.mockResolvedValue({
      uid: 'uid-doc',
      email: 'student@example.edu',
      name: 'Student',
    });
    mockUserFindOneAndUpdate.mockResolvedValue({});
    mockDocumentCreate.mockImplementation(async (doc) => ({ _id: '507f1f77bcf86cd799439011', ...doc }));

    const createRes = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
      body: JSON.stringify({
        title: 'My Essay',
        bodyHtml: '<p onclick="evil()">Draft</p><script>bad()</script>',
        citationStyle: 'apa',
        citations: [],
      }),
    });

    expect(createRes.status).toBe(201);
    expect(mockDocumentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        bodyHtml: '<p>Draft</p>',
      }),
    );

    const invalidIdRes = await fetch(`${baseUrl}/api/documents/not-a-valid-id`, {
      headers: {
        Authorization: 'Bearer test-token',
      },
    });
    expect(invalidIdRes.status).toBe(400);
  });

  it('supports deleting owned workspaces and detaches workspace documents', async () => {
    mockVerifyIdToken.mockResolvedValue({
      uid: 'uid-owner',
      email: 'owner@example.edu',
      name: 'Owner',
    });
    mockUserFindOneAndUpdate.mockResolvedValue({});
    const deleteOne = vi.fn().mockResolvedValue({});
    mockWorkspaceFindOne.mockResolvedValue({
      workspaceId: 'ws-1',
      ownerId: 'uid-owner',
      deleteOne,
    });
    mockDocumentUpdateMany.mockResolvedValue({});

    const res = await fetch(`${baseUrl}/api/workspaces/ws-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer test-token' },
    });

    expect(res.status).toBe(204);
    expect(mockDocumentUpdateMany).toHaveBeenCalledWith(
      { workspaceId: 'ws-1' },
      { $unset: { workspaceId: 1 } },
    );
    expect(deleteOne).toHaveBeenCalledTimes(1);
  });

  it('catches SMTP failures on contact route without crashing the server', async () => {
    mockSendMail.mockRejectedValueOnce(new Error('SMTP connection refused'));

    const res = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice',
        email: 'alice@example.com',
        message: 'Hello, I need help with Harvard referencing.',
      }),
    });

    expect(res.status).toBe(502);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain('Unable to send');
  });
});
