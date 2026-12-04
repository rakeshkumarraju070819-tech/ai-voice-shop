import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import mongoose from 'mongoose';
import { createApp } from './app';

test('health reports a live server and unavailable database when MongoDB is disconnected', async () => {
  assert.equal(mongoose.connection.readyState, 0);
  const server = http.createServer(createApp());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    const health = await response.json() as {
      server: string;
      backend: string;
      database: string;
      mongodb: string;
      databasePing: string;
      ready: boolean;
      gemini: string;
      error?: string;
    };
    assert.equal(response.status, 503);
    assert.equal(health.server, 'connected');
    assert.equal(health.backend, 'online');
    assert.equal(health.database, 'disconnected');
    assert.equal(health.mongodb, 'disconnected');
    assert.equal(health.databasePing, 'not_attempted');
    assert.equal(health.ready, false);
    assert.match(health.gemini, /^(not_checked|not_configured)$/);
    assert.match(health.error ?? '', /MongoDB is disconnected/);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('API requests report database unavailability instead of failing as a network error', async () => {
  assert.equal(mongoose.connection.readyState, 0);
  const server = http.createServer(createApp());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@example.com', password: 'password' }),
    });
    const body = await response.json() as { error: { code: string } };
    assert.equal(response.status, 503);
    assert.equal(body.error.code, 'DATABASE_UNAVAILABLE');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('database retry endpoint requires an authenticated user', async () => {
  const server = http.createServer(createApp());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/system/database/retry`, {
      method: 'POST',
    });
    const body = await response.json() as { error: { code: string } };
    assert.equal(response.status, 401);
    assert.equal(body.error.code, 'UNAUTHENTICATED');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
