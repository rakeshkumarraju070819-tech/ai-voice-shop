import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDatabaseError } from './db';
import { isTransactionUnsupported } from '../services/transactionRunner';

test('MongoDB authentication failures are distinguished from network failures', () => {
  assert.equal(
    classifyDatabaseError({
      name: 'MongoServerError',
      code: 18,
      codeName: 'AuthenticationFailed',
      message: 'Authentication failed.',
    }),
    'authentication_failed',
  );
});

test('MongoDB TLS failures are reported as tls_failure', () => {
  assert.equal(
    classifyDatabaseError({
      name: 'MongoServerSelectionError',
      message: 'TLS alert internal error',
      cause: { name: 'MongoNetworkError', code: 'ECONNRESET' },
    }),
    'tls_failure',
  );
});

test('MongoDB DNS failures are reported as dns_failure', () => {
  assert.equal(
    classifyDatabaseError({
      name: 'MongoServerSelectionError',
      message: 'querySrv ENOTFOUND _mongodb._tcp.cluster.mongodb.net',
    }),
    'dns_failure',
  );
});

test('MongoDB network and pool failures are reported as network_unavailable', () => {
  assert.equal(
    classifyDatabaseError({
      name: 'MongoNetworkError',
      code: 'ETIMEDOUT',
      message: 'connection timed out',
    }),
    'network_unavailable',
  );
});

test('malformed MongoDB URIs are reported as configuration errors', () => {
  assert.equal(
    classifyDatabaseError({ name: 'MongoParseError', message: 'Invalid scheme, expected connection string' }),
    'configuration_invalid',
  );
});

test('unclassified MongoDB errors remain disconnected without exposing details', () => {
  assert.equal(classifyDatabaseError(new Error('unexpected driver failure')), 'disconnected');
});

test('unsupported MongoDB transactions are detected instead of falling back to partial writes', () => {
  assert.equal(isTransactionUnsupported({ codeName: 'IllegalOperation' }), true);
  assert.equal(isTransactionUnsupported({ message: 'Transaction numbers are only allowed on a replica set' }), true);
  assert.equal(isTransactionUnsupported(new Error('unrelated database error')), false);
});
